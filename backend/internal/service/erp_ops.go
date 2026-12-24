package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

// ERPUserRoleReader narrows *repo.UserRepo for role-based checks (e.g. HR salary redaction).
type ERPUserRoleReader interface {
	GetUserRoles(userID int64) ([]model.Role, error)
}

// ERPOpsService implements Projects/Timesheets, Support/SLA/RMA/Maintenance,
// HR/Employees/Leave/Attendance, and Fixed Assets/Depreciation.
type ERPOpsService struct {
	repo     *repo.ERPOpsRepo
	roleRepo ERPUserRoleReader
	platform ERPPlatformHooks
	wms      WMSStockPoster
	finance  FinanceGLPoster
	nowFn    func() time.Time
}

func NewERPOpsService(opsRepo *repo.ERPOpsRepo, roleRepo ERPUserRoleReader, platform ERPPlatformHooks) *ERPOpsService {
	return &ERPOpsService{
		repo:     opsRepo,
		roleRepo: roleRepo,
		platform: platform,
		nowFn:    time.Now,
	}
}

func (s *ERPOpsService) SetWMSPoster(wms WMSStockPoster) {
	s.wms = wms
}

func (s *ERPOpsService) SetFinancePoster(fin FinanceGLPoster) {
	s.finance = fin
}

func (s *ERPOpsService) SetClock(fn func() time.Time) {
	if fn != nil {
		s.nowFn = fn
	}
}

func (s *ERPOpsService) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

func opsRound2(v float64) float64 {
	return math.Round(v*100) / 100
}

func opsRound4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func (s *ERPOpsService) nextDocNo(ctx context.Context, tx *sql.Tx, doctype, fallbackPrefix string) (string, error) {
	if s.platform != nil {
		if no, err := s.platform.NextDocNo(ctx, tx, doctype); err == nil && no != "" {
			return no, nil
		}
	}
	return fmt.Sprintf("%s-%s-%04d", fallbackPrefix, s.now().Format("20060102"), s.now().UnixNano()%10000), nil
}

func (s *ERPOpsService) logActivity(ctx context.Context, tx *sql.Tx, doctype string, docID int64, actType, content string, userID, realUserID int64) {
	if s.platform == nil || docID <= 0 {
		return
	}
	if realUserID <= 0 {
		realUserID = userID
	}
	_ = s.platform.LogActivity(ctx, tx, model.ERPDocumentActivityInput{
		Doctype:         doctype,
		DocID:           docID,
		ActivityType:    actType,
		Content:         content,
		ActorUserID:     userID,
		RealActorUserID: realUserID,
	})
}

func (s *ERPOpsService) recordLink(ctx context.Context, tx *sql.Tx, srcType string, srcID int64, srcNo, tgtType string, tgtID int64, tgtNo, linkType string, userID int64) {
	if s.platform == nil || srcID <= 0 || tgtID <= 0 {
		return
	}
	u := userID
	_ = s.platform.RecordLink(ctx, tx, model.ERPDocumentLinkInput{
		SourceDoctype: srcType,
		SourceID:      srcID,
		SourceNo:      srcNo,
		TargetDoctype: tgtType,
		TargetID:      tgtID,
		TargetNo:      tgtNo,
		LinkType:      linkType,
		CreatedBy:     &u,
	})
}

// ============================================================================
// 1. Projects, WBS Tasks (Cycle Guard & Weighted Rollup) & Timesheets
// ============================================================================

func (s *ERPOpsService) ListProjects(f model.ERPProjectFilter) ([]model.ERPProject, int64, error) {
	return s.repo.ListProjects(f)
}

func (s *ERPOpsService) GetProject(ctx context.Context, id int64) (*model.ERPProject, error) {
	p, err := s.repo.GetProject(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 项目不存在", ErrERPNotFound)
	}
	return p, err
}

func (s *ERPOpsService) CreateProject(ctx context.Context, userID, realUserID int64, in *model.ERPProjectInput) (*model.ERPProject, error) {
	if in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 项目名称不能为空", ErrERPInvalidInput)
	}
	status := normalizeProjectStatus(in.Status)
	priority := normalizeOpsPriority(in.Priority)
	method := normalizeProgressMethod(in.ProgressMethod)
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "CNY"
	}
	projType := strings.TrimSpace(in.ProjectType)
	if projType == "" {
		projType = "implementation"
	}
	pct := 0.0
	if in.ProgressPct != nil {
		pct = opsClampPct(*in.ProgressPct)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	projNo := strings.TrimSpace(in.ProjectNo)
	if projNo == "" {
		projNo, err = s.nextDocNo(ctx, tx, "project", "PRJ")
		if err != nil {
			return nil, err
		}
	}

	createdBy := userID
	p := &model.ERPProject{
		ProjectNo:       projNo,
		Name:            strings.TrimSpace(in.Name),
		ProjectType:     projType,
		Status:          status,
		Priority:        priority,
		CustomerID:      in.CustomerID,
		TradeOrderID:    in.TradeOrderID,
		ManagerID:       in.ManagerID,
		DepartmentID:    in.DepartmentID,
		CostCenterID:    in.CostCenterID,
		StartDate:       strings.TrimSpace(in.StartDate),
		EndDate:         strings.TrimSpace(in.EndDate),
		ActualStartDate: strings.TrimSpace(in.ActualStartDate),
		ActualEndDate:   strings.TrimSpace(in.ActualEndDate),
		ProgressMethod:  method,
		ProgressPct:     pct,
		ContractAmount:  in.ContractAmount,
		EstimatedCost:   in.EstimatedCost,
		Currency:        currency,
		MemberIDs:       opsDedupePositiveIDs(in.MemberIDs),
		CustomFields:    in.CustomFields,
		Notes:           strings.TrimSpace(in.Notes),
		CreatedBy:       &createdBy,
	}
	id, err := s.repo.CreateProjectTx(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	if p.TradeOrderID != nil && *p.TradeOrderID > 0 {
		s.recordLink(ctx, tx, "trade_order", *p.TradeOrderID, "", "project", id, projNo, "linked_project", userID)
	}
	s.logActivity(ctx, tx, "project", id, "system", fmt.Sprintf("创建项目 %s「%s」", projNo, p.Name), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetProject(ctx, nil, id)
}

func (s *ERPOpsService) UpdateProject(ctx context.Context, userID, realUserID, id int64, in *model.ERPProjectInput) (*model.ERPProject, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 项目参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetProject(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 项目不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	method := normalizeProgressMethod(in.ProgressMethod)
	pct := existing.ProgressPct
	if in.ProgressPct != nil && method == "manual" {
		pct = opsClampPct(*in.ProgressPct)
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = existing.Currency
	}
	projType := strings.TrimSpace(in.ProjectType)
	if projType == "" {
		projType = existing.ProjectType
	}
	upd := &model.ERPProject{
		Name:            strings.TrimSpace(in.Name),
		ProjectType:     projType,
		Status:          normalizeProjectStatus(opsNonEmptyOr(in.Status, existing.Status)),
		Priority:        normalizeOpsPriority(opsNonEmptyOr(in.Priority, existing.Priority)),
		CustomerID:      in.CustomerID,
		TradeOrderID:    in.TradeOrderID,
		ManagerID:       in.ManagerID,
		DepartmentID:    in.DepartmentID,
		CostCenterID:    in.CostCenterID,
		StartDate:       strings.TrimSpace(in.StartDate),
		EndDate:         strings.TrimSpace(in.EndDate),
		ActualStartDate: strings.TrimSpace(in.ActualStartDate),
		ActualEndDate:   strings.TrimSpace(in.ActualEndDate),
		ProgressMethod:  method,
		ProgressPct:     pct,
		ContractAmount:  in.ContractAmount,
		EstimatedCost:   in.EstimatedCost,
		Currency:        currency,
		MemberIDs:       opsDedupePositiveIDs(in.MemberIDs),
		CustomFields:    in.CustomFields,
		Notes:           strings.TrimSpace(in.Notes),
	}
	if err := s.repo.UpdateProjectTx(ctx, tx, id, upd); err != nil {
		return nil, err
	}
	if method != "manual" {
		if err := s.recalcProjectProgressTx(ctx, tx, id, method); err != nil {
			return nil, err
		}
	}
	s.logActivity(ctx, tx, "project", id, "field_change", fmt.Sprintf("更新项目「%s」（状态：%s）", upd.Name, upd.Status), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetProject(ctx, nil, id)
}

func (s *ERPOpsService) DeleteProject(id int64) error {
	err := s.repo.DeleteProject(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 项目不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) GetProjectProfitability(ctx context.Context, projectID int64) (*model.ERPProjectProfitability, error) {
	prof, err := s.repo.GetProjectProfitability(ctx, projectID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 项目不存在", ErrERPNotFound)
	}
	return prof, err
}

func (s *ERPOpsService) GetProjectDashboard(ctx context.Context) (*model.ERPProjectDashboard, error) {
	return s.repo.GetProjectDashboard(ctx)
}

// ============================================================================
// WBS Tree Tasks, Pure Cycle Guard & Weighted Rollup
// ============================================================================

// HasTaskDependencyCycle detects whether setting taskID's outgoing dependencies
// to proposedDeps introduces any cycle in existingEdges (task -> depends_on_ids).
func HasTaskDependencyCycle(taskID int64, proposedDeps []int64, existingEdges map[int64][]int64) bool {
	if taskID <= 0 || len(proposedDeps) == 0 {
		return false
	}
	visited := make(map[int64]bool)
	stack := make([]int64, 0, len(proposedDeps))
	for _, dep := range proposedDeps {
		if dep == taskID {
			return true
		}
		if dep > 0 {
			stack = append(stack, dep)
		}
	}
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if cur == taskID {
			return true
		}
		if visited[cur] {
			continue
		}
		visited[cur] = true
		for _, nxt := range existingEdges[cur] {
			if nxt == taskID {
				return true
			}
			if nxt > 0 && !visited[nxt] {
				stack = append(stack, nxt)
			}
		}
	}
	return false
}

// ComputeProjectProgressPct computes weighted or count-based project completion %.
func ComputeProjectProgressPct(method string, tasks []model.ERPProjectTask) float64 {
	active := make([]model.ERPProjectTask, 0, len(tasks))
	leafs := make([]model.ERPProjectTask, 0, len(tasks))
	for _, t := range tasks {
		if t.Status == "cancelled" {
			continue
		}
		active = append(active, t)
		if !t.IsGroup {
			leafs = append(leafs, t)
		}
	}
	target := leafs
	if len(target) == 0 {
		target = active
	}
	if len(target) == 0 {
		return 0
	}

	if method == "task_count" {
		done := 0
		for _, t := range target {
			if t.Status == "done" || t.ProgressPct >= 100 {
				done++
			}
		}
		return opsRound2(float64(done) / float64(len(target)) * 100)
	}

	// Default: task_weight
	var weightedSum, totalWeight float64
	for _, t := range target {
		w := t.Weight
		if w <= 0 {
			w = 1
		}
		p := opsClampPct(t.ProgressPct)
		if t.Status == "done" {
			p = 100
		}
		weightedSum += w * p
		totalWeight += w
	}
	if totalWeight <= 0 {
		return 0
	}
	return opsRound2(weightedSum / totalWeight)
}

// BuildProjectTaskTree nests flat project tasks into a WBS hierarchy.
func BuildProjectTaskTree(flat []model.ERPProjectTask) []model.ERPProjectTask {
	exists := make(map[int64]bool, len(flat))
	for _, t := range flat {
		exists[t.ID] = true
	}
	byParent := make(map[int64][]model.ERPProjectTask)
	roots := make([]model.ERPProjectTask, 0)
	for _, t := range flat {
		if t.ParentID == nil || !exists[*t.ParentID] {
			roots = append(roots, t)
		} else {
			byParent[*t.ParentID] = append(byParent[*t.ParentID], t)
		}
	}
	var attach func([]model.ERPProjectTask, map[int64]bool) []model.ERPProjectTask
	attach = func(nodes []model.ERPProjectTask, seen map[int64]bool) []model.ERPProjectTask {
		out := make([]model.ERPProjectTask, 0, len(nodes))
		for _, n := range nodes {
			if seen[n.ID] {
				continue
			}
			seen[n.ID] = true
			if children := byParent[n.ID]; len(children) > 0 {
				n.Children = attach(children, seen)
			}
			out = append(out, n)
		}
		return out
	}
	return attach(roots, map[int64]bool{})
}

func (s *ERPOpsService) recalcProjectProgressTx(ctx context.Context, tx *sql.Tx, projectID int64, methodOverride string) error {
	method := methodOverride
	if method == "" {
		proj, err := s.repo.GetProject(ctx, tx, projectID)
		if err != nil {
			return err
		}
		method = proj.ProgressMethod
	}
	if method == "manual" {
		return nil
	}
	tasks, err := s.repo.ListProjectTasks(ctx, tx, projectID)
	if err != nil {
		return err
	}
	pct := ComputeProjectProgressPct(method, tasks)
	return s.repo.UpdateProjectProgressTx(ctx, tx, projectID, pct)
}

func (s *ERPOpsService) ListProjectTasks(ctx context.Context, projectID int64, asTree bool) ([]model.ERPProjectTask, error) {
	if projectID <= 0 {
		return nil, fmt.Errorf("%w: 项目编号无效", ErrERPInvalidInput)
	}
	flat, err := s.repo.ListProjectTasks(ctx, nil, projectID)
	if err != nil {
		return nil, err
	}
	if asTree {
		return BuildProjectTaskTree(flat), nil
	}
	return flat, nil
}

func (s *ERPOpsService) CreateProjectTask(ctx context.Context, userID, realUserID, projectID int64, in *model.ERPProjectTaskInput) (*model.ERPProjectTask, error) {
	if in == nil || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 任务标题不能为空", ErrERPInvalidInput)
	}
	if projectID <= 0 {
		projectID = in.ProjectID
	}
	if projectID <= 0 {
		return nil, fmt.Errorf("%w: 缺少所属项目编号", ErrERPInvalidInput)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	proj, err := s.repo.GetProject(ctx, tx, projectID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 所属项目不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	deps := opsDedupePositiveIDs(in.DependsOnIDs)
	if len(deps) > 0 {
		ok, err := s.repo.VerifyTaskIDsBelongToProjectTx(ctx, tx, projectID, deps)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%w: 前置依赖任务必须属于同一项目", ErrERPInvalidInput)
		}
	}
	if in.ParentID != nil && *in.ParentID > 0 {
		ok, err := s.repo.VerifyTaskIDsBelongToProjectTx(ctx, tx, projectID, []int64{*in.ParentID})
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%w: 上级 WBS 任务必须属于同一项目", ErrERPInvalidInput)
		}
	}

	status := normalizeProjectTaskStatus(in.Status)
	pct := opsClampPct(in.ProgressPct)
	var completedAt *time.Time
	if status == "done" {
		pct = 100
		now := s.now()
		completedAt = &now
	}
	weight := 1.0
	if in.Weight != nil && *in.Weight >= 0 {
		weight = *in.Weight
	}
	taskType := strings.TrimSpace(in.TaskType)
	if taskType == "" {
		taskType = "task"
	}
	if in.IsMilestone {
		taskType = "milestone"
	}

	createdBy := userID
	task := &model.ERPProjectTask{
		ProjectID:      projectID,
		ParentID:       in.ParentID,
		Title:          strings.TrimSpace(in.Title),
		TaskType:       taskType,
		Status:         status,
		Priority:       normalizeOpsPriority(in.Priority),
		AssigneeID:     in.AssigneeID,
		IsGroup:        in.IsGroup,
		IsMilestone:    in.IsMilestone,
		Weight:         weight,
		ProgressPct:    pct,
		StartDate:      strings.TrimSpace(in.StartDate),
		DueDate:        strings.TrimSpace(in.DueDate),
		CompletedAt:    completedAt,
		EstimatedHours: in.EstimatedHours,
		DependsOnIDs:   deps,
		SortOrder:      in.SortOrder,
		Description:    strings.TrimSpace(in.Description),
		CreatedBy:      &createdBy,
	}
	id, err := s.repo.CreateProjectTaskTx(ctx, tx, task)
	if err != nil {
		return nil, err
	}
	if err := s.recalcProjectProgressTx(ctx, tx, projectID, proj.ProgressMethod); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "project", projectID, "system", fmt.Sprintf("新增 WBS 任务「%s」", task.Title), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetProjectTask(ctx, nil, id)
}

func (s *ERPOpsService) UpdateProjectTask(ctx context.Context, userID, realUserID, taskID int64, in *model.ERPProjectTaskInput) (*model.ERPProjectTask, error) {
	if taskID <= 0 || in == nil || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 任务参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetProjectTask(ctx, tx, taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 任务不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	projectID := existing.ProjectID

	deps := opsDedupePositiveIDs(in.DependsOnIDs)
	for _, depID := range deps {
		if depID == taskID {
			return nil, fmt.Errorf("%w: 任务不能依赖自身", ErrERPInvalidInput)
		}
	}
	if len(deps) > 0 {
		ok, err := s.repo.VerifyTaskIDsBelongToProjectTx(ctx, tx, projectID, deps)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%w: 前置依赖任务必须属于同一项目", ErrERPInvalidInput)
		}
		hasCycle, err := s.repo.CheckProjectTaskDependencyCycleTx(ctx, tx, projectID, taskID, deps)
		if err != nil {
			return nil, err
		}
		if hasCycle {
			return nil, fmt.Errorf("%w: 检测到任务依赖环路，请取消循环前置依赖", ErrERPInvalidInput)
		}
	}

	// Check parent WBS cycle
	if in.ParentID != nil && *in.ParentID > 0 {
		if *in.ParentID == taskID {
			return nil, fmt.Errorf("%w: 上级 WBS 任务不能为自身", ErrERPInvalidInput)
		}
		allTasks, err := s.repo.ListProjectTasks(ctx, tx, projectID)
		if err != nil {
			return nil, err
		}
		parentMap := make(map[int64]*int64, len(allTasks))
		for _, t := range allTasks {
			parentMap[t.ID] = t.ParentID
		}
		cur := in.ParentID
		for steps := 0; cur != nil && steps < len(allTasks)+2; steps++ {
			if *cur == taskID {
				return nil, fmt.Errorf("%w: 上级 WBS 层级设置将导致循环嵌套", ErrERPInvalidInput)
			}
			cur = parentMap[*cur]
		}
	}

	status := normalizeProjectTaskStatus(opsNonEmptyOr(in.Status, existing.Status))
	pct := opsClampPct(in.ProgressPct)
	completedAt := existing.CompletedAt
	if status == "done" {
		pct = 100
		if completedAt == nil {
			now := s.now()
			completedAt = &now
		}
	} else {
		completedAt = nil
	}
	weight := existing.Weight
	if in.Weight != nil && *in.Weight >= 0 {
		weight = *in.Weight
	}
	taskType := opsNonEmptyOr(in.TaskType, existing.TaskType)
	if in.IsMilestone {
		taskType = "milestone"
	}

	upd := &model.ERPProjectTask{
		ParentID:       in.ParentID,
		Title:          strings.TrimSpace(in.Title),
		TaskType:       taskType,
		Status:         status,
		Priority:       normalizeOpsPriority(opsNonEmptyOr(in.Priority, existing.Priority)),
		AssigneeID:     in.AssigneeID,
		IsGroup:        in.IsGroup,
		IsMilestone:    in.IsMilestone,
		Weight:         weight,
		ProgressPct:    pct,
		StartDate:      strings.TrimSpace(in.StartDate),
		DueDate:        strings.TrimSpace(in.DueDate),
		CompletedAt:    completedAt,
		EstimatedHours: in.EstimatedHours,
		DependsOnIDs:   deps,
		SortOrder:      in.SortOrder,
		Description:    strings.TrimSpace(in.Description),
	}
	if err := s.repo.UpdateProjectTaskTx(ctx, tx, taskID, upd); err != nil {
		return nil, err
	}
	if err := s.recalcProjectProgressTx(ctx, tx, projectID, ""); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "project", projectID, "field_change", fmt.Sprintf("更新任务「%s」（状态：%s，进度：%.0f%%）", upd.Title, upd.Status, upd.ProgressPct), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetProjectTask(ctx, nil, taskID)
}

func (s *ERPOpsService) DeleteProjectTask(ctx context.Context, userID, realUserID, taskID int64) error {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	projectID, err := s.repo.DeleteProjectTaskTx(ctx, tx, taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 任务不存在", ErrERPNotFound)
	}
	if err != nil {
		return err
	}
	if err := s.recalcProjectProgressTx(ctx, tx, projectID, ""); err != nil {
		return err
	}
	s.logActivity(ctx, tx, "project", projectID, "system", fmt.Sprintf("删除 WBS 任务 #%d", taskID), userID, realUserID)
	return tx.Commit()
}

// ============================================================================
// Activity Types & Timesheets
// ============================================================================

func (s *ERPOpsService) ListActivityTypes(enabledOnly bool) ([]model.ERPActivityType, error) {
	return s.repo.ListActivityTypes(enabledOnly)
}

func (s *ERPOpsService) CreateActivityType(in *model.ERPActivityTypeInput) (*model.ERPActivityType, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 作业编码与名称不能为空", ErrERPInvalidInput)
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	return s.repo.CreateActivityType(&model.ERPActivityType{
		Code:               strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:               strings.TrimSpace(in.Name),
		DefaultCostingRate: math.Max(0, in.DefaultCostingRate),
		DefaultBillingRate: math.Max(0, in.DefaultBillingRate),
		Description:        strings.TrimSpace(in.Description),
		Enabled:            en,
	})
}

func (s *ERPOpsService) UpdateActivityType(id int64, in *model.ERPActivityTypeInput) (*model.ERPActivityType, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 作业类型参数无效", ErrERPInvalidInput)
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	out, err := s.repo.UpdateActivityType(id, &model.ERPActivityType{
		Code:               strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:               strings.TrimSpace(in.Name),
		DefaultCostingRate: math.Max(0, in.DefaultCostingRate),
		DefaultBillingRate: math.Max(0, in.DefaultBillingRate),
		Description:        strings.TrimSpace(in.Description),
		Enabled:            en,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 作业类型不存在", ErrERPNotFound)
	}
	return out, err
}

func (s *ERPOpsService) DeleteActivityType(id int64) error {
	err := s.repo.DeleteActivityType(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 作业类型不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) ListTimesheets(f model.ERPTimesheetFilter) ([]model.ERPTimesheet, int64, error) {
	return s.repo.ListTimesheets(f)
}

func (s *ERPOpsService) CreateTimesheet(ctx context.Context, userID, realUserID int64, in *model.ERPTimesheetInput) (*model.ERPTimesheet, error) {
	if in == nil || in.ProjectID <= 0 || in.Hours <= 0 {
		return nil, fmt.Errorf("%w: 项目编号与工时必须大于 0", ErrERPInvalidInput)
	}
	empUserID := in.EmployeeUserID
	if empUserID <= 0 {
		empUserID = userID
	}
	workDate := strings.TrimSpace(in.WorkDate)
	if workDate == "" {
		workDate = s.now().Format("2006-01-02")
	}
	isBillable := true
	if in.IsBillable != nil {
		isBillable = *in.IsBillable
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	costRate, billRate := 0.0, 0.0
	if in.ActivityTypeID != nil && *in.ActivityTypeID > 0 {
		if at, err := s.repo.GetActivityType(ctx, tx, *in.ActivityTypeID); err == nil && at != nil {
			costRate = at.DefaultCostingRate
			billRate = at.DefaultBillingRate
		}
	}
	if in.CostingRate != nil {
		costRate = math.Max(0, *in.CostingRate)
	}
	if in.BillingRate != nil {
		billRate = math.Max(0, *in.BillingRate)
	}
	costAmt := opsRound4(in.Hours * costRate)
	billAmt := 0.0
	if isBillable {
		billAmt = opsRound4(in.Hours * billRate)
	}

	tsNo, err := s.nextDocNo(ctx, tx, "timesheet", "TS")
	if err != nil {
		return nil, err
	}
	createdBy := userID
	ts := &model.ERPTimesheet{
		TimesheetNo:    tsNo,
		EmployeeUserID: empUserID,
		ProjectID:      in.ProjectID,
		TaskID:         in.TaskID,
		ActivityTypeID: in.ActivityTypeID,
		WorkDate:       workDate,
		Hours:          in.Hours,
		IsBillable:     isBillable,
		CostingRate:    costRate,
		CostingAmount:  costAmt,
		BillingRate:    billRate,
		BillingAmount:  billAmt,
		Status:         "draft",
		Notes:          strings.TrimSpace(in.Notes),
		CreatedBy:      &createdBy,
	}
	id, err := s.repo.CreateTimesheetTx(ctx, tx, ts)
	if err != nil {
		return nil, err
	}
	if ts.TaskID != nil && *ts.TaskID > 0 {
		_ = s.repo.RecalcProjectTaskActualHoursTx(ctx, tx, *ts.TaskID)
	}
	s.logActivity(ctx, tx, "project", ts.ProjectID, "system", fmt.Sprintf("登记工时 %s（%.2f 小时）", tsNo, ts.Hours), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetTimesheet(ctx, nil, id)
}

func (s *ERPOpsService) UpdateTimesheet(ctx context.Context, userID, id int64, in *model.ERPTimesheetInput) (*model.ERPTimesheet, error) {
	if id <= 0 || in == nil || in.ProjectID <= 0 || in.Hours <= 0 {
		return nil, fmt.Errorf("%w: 工时参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetTimesheet(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 工时记录不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if existing.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的工时单允许修改", ErrERPInvalidInput)
	}

	empUserID := in.EmployeeUserID
	if empUserID <= 0 {
		empUserID = existing.EmployeeUserID
	}
	workDate := opsNonEmptyOr(in.WorkDate, existing.WorkDate)
	isBillable := existing.IsBillable
	if in.IsBillable != nil {
		isBillable = *in.IsBillable
	}
	costRate, billRate := existing.CostingRate, existing.BillingRate
	if in.ActivityTypeID != nil && *in.ActivityTypeID > 0 && (existing.ActivityTypeID == nil || *existing.ActivityTypeID != *in.ActivityTypeID) {
		if at, err := s.repo.GetActivityType(ctx, tx, *in.ActivityTypeID); err == nil && at != nil {
			costRate = at.DefaultCostingRate
			billRate = at.DefaultBillingRate
		}
	}
	if in.CostingRate != nil {
		costRate = math.Max(0, *in.CostingRate)
	}
	if in.BillingRate != nil {
		billRate = math.Max(0, *in.BillingRate)
	}
	billAmt := 0.0
	if isBillable {
		billAmt = opsRound4(in.Hours * billRate)
	}

	upd := &model.ERPTimesheet{
		EmployeeUserID: empUserID,
		ProjectID:      in.ProjectID,
		TaskID:         in.TaskID,
		ActivityTypeID: in.ActivityTypeID,
		WorkDate:       workDate,
		Hours:          in.Hours,
		IsBillable:     isBillable,
		CostingRate:    costRate,
		CostingAmount:  opsRound4(in.Hours * costRate),
		BillingRate:    billRate,
		BillingAmount:  billAmt,
		Notes:          strings.TrimSpace(in.Notes),
	}
	if err := s.repo.UpdateTimesheetTx(ctx, tx, id, upd); err != nil {
		return nil, err
	}
	if existing.TaskID != nil && *existing.TaskID > 0 {
		_ = s.repo.RecalcProjectTaskActualHoursTx(ctx, tx, *existing.TaskID)
	}
	if upd.TaskID != nil && *upd.TaskID > 0 {
		_ = s.repo.RecalcProjectTaskActualHoursTx(ctx, tx, *upd.TaskID)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetTimesheet(ctx, nil, id)
}

func (s *ERPOpsService) SubmitTimesheet(ctx context.Context, userID, realUserID, id int64) (*model.ERPTimesheet, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	ts, err := s.repo.GetTimesheet(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 工时记录不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if ts.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的工时单可以提交", ErrERPInvalidInput)
	}
	if err := s.repo.SubmitTimesheetTx(ctx, tx, id); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "project", ts.ProjectID, "status_change", fmt.Sprintf("提交工时单 %s（%.2f 小时）", ts.TimesheetNo, ts.Hours), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetTimesheet(ctx, nil, id)
}

func (s *ERPOpsService) BillTimesheet(ctx context.Context, userID, realUserID, id int64, in *model.ERPTimesheetBillInput) (*model.ERPTimesheet, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	ts, err := s.repo.GetTimesheet(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 工时记录不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if ts.Status != "submitted" && ts.Status != "approved" {
		return nil, fmt.Errorf("%w: 请先提交工时单后再标记开票", ErrERPInvalidInput)
	}
	if !ts.IsBillable {
		return nil, fmt.Errorf("%w: 该工时单标记为不可开票", ErrERPInvalidInput)
	}

	billAmt := ts.BillingAmount
	var invoiceID *int64
	notes := ""
	if in != nil {
		if in.BillingAmount != nil && *in.BillingAmount > 0 {
			billAmt = opsRound4(*in.BillingAmount)
		}
		invoiceID = in.BilledInvoiceID
		notes = strings.TrimSpace(in.Notes)
	}
	if err := s.repo.BillTimesheetTx(ctx, tx, id, invoiceID, billAmt, notes); err != nil {
		return nil, err
	}
	if billAmt > 0 {
		if err := s.repo.AddProjectBilledAmountTx(ctx, tx, ts.ProjectID, billAmt); err != nil {
			return nil, err
		}
	}
	if invoiceID != nil && *invoiceID > 0 {
		s.recordLink(ctx, tx, "project", ts.ProjectID, ts.ProjectNo, "ar_invoice", *invoiceID, "", "timesheet_billed", userID)
	}
	s.logActivity(ctx, tx, "project", ts.ProjectID, "status_change", fmt.Sprintf("工时单 %s 已标记开票（金额：%.2f）", ts.TimesheetNo, billAmt), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetTimesheet(ctx, nil, id)
}

func (s *ERPOpsService) DeleteTimesheet(ctx context.Context, id int64) error {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	taskID, err := s.repo.DeleteTimesheetTx(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 工时记录不存在", ErrERPNotFound)
	}
	if err != nil {
		return err
	}
	if taskID != nil && *taskID > 0 {
		_ = s.repo.RecalcProjectTaskActualHoursTx(ctx, tx, *taskID)
	}
	return tx.Commit()
}

// ============================================================================
// 2. Support SLA Engine, Tickets (On-Hold Pause), Warranty RMA & Maintenance
// ============================================================================

// ComputeSLADeadline calculates an SLA target timestamp honoring optional
// business hours & workdays (ISO weekday: 1=Mon .. 7=Sun).
func ComputeSLADeadline(start time.Time, durationMinutes int, workingHoursOnly bool, workStartHour, workEndHour int, workDays []int) time.Time {
	if durationMinutes <= 0 {
		return start
	}
	if !workingHoursOnly {
		return start.Add(time.Duration(durationMinutes) * time.Minute)
	}
	if workStartHour < 0 || workStartHour > 23 {
		workStartHour = 9
	}
	if workEndHour <= workStartHour || workEndHour > 24 {
		workEndHour = 18
	}
	allowedDays := make(map[int]bool, 7)
	if len(workDays) == 0 {
		for _, d := range []int{1, 2, 3, 4, 5} {
			allowedDays[d] = true
		}
	} else {
		for _, d := range workDays {
			allowedDays[d] = true
		}
	}

	remaining := time.Duration(durationMinutes) * time.Minute
	cur := start
	loc := start.Location()

	isoWeekday := func(wd time.Weekday) int {
		if wd == time.Sunday {
			return 7
		}
		return int(wd)
	}

	for guard := 0; remaining > 0 && guard < 3650; guard++ {
		if !allowedDays[isoWeekday(cur.Weekday())] {
			nextDay := time.Date(cur.Year(), cur.Month(), cur.Day()+1, workStartHour, 0, 0, 0, loc)
			cur = nextDay
			continue
		}
		dayStart := time.Date(cur.Year(), cur.Month(), cur.Day(), workStartHour, 0, 0, 0, loc)
		dayEnd := time.Date(cur.Year(), cur.Month(), cur.Day(), workEndHour, 0, 0, 0, loc)
		if cur.Before(dayStart) {
			cur = dayStart
		}
		if !cur.Before(dayEnd) {
			cur = time.Date(cur.Year(), cur.Month(), cur.Day()+1, workStartHour, 0, 0, 0, loc)
			continue
		}
		avail := dayEnd.Sub(cur)
		if remaining <= avail {
			return cur.Add(remaining)
		}
		remaining -= avail
		cur = time.Date(cur.Year(), cur.Month(), cur.Day()+1, workStartHour, 0, 0, 0, loc)
	}
	return cur.Add(remaining)
}

// ApplyTicketStatusTransition applies a valid status transition on a support ticket,
// pausing the SLA timer on `on_hold` and extending deadlines when resuming.
func ApplyTicketStatusTransition(ticket *model.ERPSupportTicket, newStatus string, now time.Time) (int64, error) {
	if ticket == nil {
		return 0, fmt.Errorf("%w: 工单不存在", ErrERPNotFound)
	}
	target := normalizeSupportTicketStatus(newStatus)
	if target == "" {
		return 0, fmt.Errorf("%w: 不支持的工单状态 %q（可选：open / in_progress / on_hold / resolved / closed）", ErrERPInvalidInput, newStatus)
	}
	prev := ticket.Status
	var pausedSec int64

	// Leaving on_hold: accumulate hold duration & extend SLA deadlines!
	if prev == "on_hold" && target != "on_hold" && ticket.HoldStartedAt != nil {
		delta := now.Sub(*ticket.HoldStartedAt)
		if delta > 0 {
			pausedSec = int64(math.Round(delta.Seconds()))
			ticket.TotalHoldSeconds += pausedSec
			if ticket.ResolutionDueAt != nil {
				extended := ticket.ResolutionDueAt.Add(delta)
				ticket.ResolutionDueAt = &extended
			}
			if ticket.FirstRespondedAt == nil && ticket.ResponseDueAt != nil {
				extendedResp := ticket.ResponseDueAt.Add(delta)
				ticket.ResponseDueAt = &extendedResp
			}
		}
		ticket.HoldStartedAt = nil
	}

	// Entering on_hold: start hold timer
	if target == "on_hold" && prev != "on_hold" {
		t := now
		ticket.HoldStartedAt = &t
	}

	// First response tracking
	if (target == "in_progress" || target == "resolved" || target == "closed") && ticket.FirstRespondedAt == nil {
		t := now
		ticket.FirstRespondedAt = &t
	}

	// Resolution / closure timestamps
	if target == "resolved" {
		t := now
		ticket.ResolvedAt = &t
	} else if target == "closed" {
		if ticket.ResolvedAt == nil {
			t := now
			ticket.ResolvedAt = &t
		}
		c := now
		ticket.ClosedAt = &c
	} else if target == "open" || target == "in_progress" {
		ticket.ResolvedAt = nil
		ticket.ClosedAt = nil
	}

	ticket.Status = target
	EnrichTicketSLAState(ticket, now)
	return pausedSec, nil
}

// EnrichTicketSLAState computes live `sla_status` and `sla_remaining_seconds`.
func EnrichTicketSLAState(ticket *model.ERPSupportTicket, now time.Time) {
	if ticket == nil {
		return
	}
	if ticket.Status == "on_hold" {
		ticket.SLAStatus = "paused"
		if ticket.ResolutionDueAt != nil {
			ref := now
			if ticket.HoldStartedAt != nil {
				ref = *ticket.HoldStartedAt
			}
			ticket.SLARemainingSeconds = int64(ticket.ResolutionDueAt.Sub(ref).Seconds())
		}
		return
	}
	if ticket.Status == "resolved" || ticket.Status == "closed" {
		ref := now
		if ticket.ResolvedAt != nil {
			ref = *ticket.ResolvedAt
		}
		breached := false
		if ticket.ResolutionDueAt != nil && ref.After(*ticket.ResolutionDueAt) {
			breached = true
		}
		if ticket.FirstRespondedAt != nil && ticket.ResponseDueAt != nil && ticket.FirstRespondedAt.After(*ticket.ResponseDueAt) {
			breached = true
		}
		if breached {
			ticket.SLAStatus = "breached"
		} else {
			ticket.SLAStatus = "fulfilled"
		}
		ticket.SLARemainingSeconds = 0
		return
	}

	if ticket.ResolutionDueAt != nil {
		rem := ticket.ResolutionDueAt.Sub(now)
		ticket.SLARemainingSeconds = int64(rem.Seconds())
		if rem < 0 {
			ticket.SLAStatus = "breached"
			return
		}
	}
	if ticket.FirstRespondedAt == nil && ticket.ResponseDueAt != nil {
		respRem := ticket.ResponseDueAt.Sub(now)
		if respRem < 0 {
			ticket.SLAStatus = "breached"
			return
		}
		if respRem <= 30*time.Minute {
			ticket.SLAStatus = "response_due"
			return
		}
	}
	if ticket.ResolutionDueAt != nil && ticket.ResolutionDueAt.Sub(now) <= 2*time.Hour {
		ticket.SLAStatus = "resolution_due"
		return
	}
	ticket.SLAStatus = "on_track"
}

func (s *ERPOpsService) ListSupportSLAs(enabledOnly bool) ([]model.ERPSupportSLA, error) {
	return s.repo.ListSupportSLAs(enabledOnly)
}

func (s *ERPOpsService) CreateSupportSLA(in *model.ERPSupportSLAInput) (*model.ERPSupportSLA, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: SLA 编码与名称不能为空", ErrERPInvalidInput)
	}
	workingOnly := true
	if in.WorkingHoursOnly != nil {
		workingOnly = *in.WorkingHoursOnly
	}
	startH, endH := 9, 18
	if in.WorkStartHour != nil {
		startH = *in.WorkStartHour
	}
	if in.WorkEndHour != nil {
		endH = *in.WorkEndHour
	}
	if endH <= startH {
		return nil, fmt.Errorf("%w: 结束工作时间必须晚于开始工作时间", ErrERPInvalidInput)
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	days := in.WorkDays
	if len(days) == 0 {
		days = []int{1, 2, 3, 4, 5}
	}
	return s.repo.CreateSupportSLA(&model.ERPSupportSLA{
		Code:              strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:              strings.TrimSpace(in.Name),
		Priority:          normalizeOpsPriority(in.Priority),
		ResponseMinutes:   in.ResponseMinutes,
		ResolutionMinutes: in.ResolutionMinutes,
		WorkingHoursOnly:  workingOnly,
		WorkStartHour:     startH,
		WorkEndHour:       endH,
		WorkDays:          days,
		IsDefault:         in.IsDefault,
		Enabled:           en,
		Description:       strings.TrimSpace(in.Description),
	})
}

func (s *ERPOpsService) UpdateSupportSLA(id int64, in *model.ERPSupportSLAInput) (*model.ERPSupportSLA, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: SLA 参数无效", ErrERPInvalidInput)
	}
	workingOnly := true
	if in.WorkingHoursOnly != nil {
		workingOnly = *in.WorkingHoursOnly
	}
	startH, endH := 9, 18
	if in.WorkStartHour != nil {
		startH = *in.WorkStartHour
	}
	if in.WorkEndHour != nil {
		endH = *in.WorkEndHour
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	days := in.WorkDays
	if len(days) == 0 {
		days = []int{1, 2, 3, 4, 5}
	}
	out, err := s.repo.UpdateSupportSLA(id, &model.ERPSupportSLA{
		Code:              strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:              strings.TrimSpace(in.Name),
		Priority:          normalizeOpsPriority(in.Priority),
		ResponseMinutes:   in.ResponseMinutes,
		ResolutionMinutes: in.ResolutionMinutes,
		WorkingHoursOnly:  workingOnly,
		WorkStartHour:     startH,
		WorkEndHour:       endH,
		WorkDays:          days,
		IsDefault:         in.IsDefault,
		Enabled:           en,
		Description:       strings.TrimSpace(in.Description),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: SLA 策略不存在", ErrERPNotFound)
	}
	return out, err
}

func (s *ERPOpsService) DeleteSupportSLA(id int64) error {
	err := s.repo.DeleteSupportSLA(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: SLA 策略不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) ListSupportTickets(f model.ERPSupportTicketFilter) ([]model.ERPSupportTicket, int64, error) {
	list, total, err := s.repo.ListSupportTickets(f)
	if err != nil {
		return nil, 0, err
	}
	now := s.now()
	for i := range list {
		EnrichTicketSLAState(&list[i], now)
	}
	return list, total, nil
}

func (s *ERPOpsService) GetSupportTicket(ctx context.Context, id int64) (*model.ERPSupportTicket, error) {
	tk, err := s.repo.GetSupportTicket(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 售后工单不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	EnrichTicketSLAState(tk, s.now())
	return tk, nil
}

func (s *ERPOpsService) CreateSupportTicket(ctx context.Context, userID, realUserID int64, in *model.ERPSupportTicketInput) (*model.ERPSupportTicket, error) {
	if in == nil || strings.TrimSpace(in.Subject) == "" {
		return nil, fmt.Errorf("%w: 工单主题不能为空", ErrERPInvalidInput)
	}
	priority := normalizeOpsPriority(in.Priority)
	category := normalizeSupportCategory(in.Category)

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var sla *model.ERPSupportSLA
	if in.SLAID != nil && *in.SLAID > 0 {
		sla, _ = s.repo.GetSupportSLA(ctx, tx, *in.SLAID)
	}
	if sla == nil {
		sla, _ = s.repo.GetDefaultSupportSLAByPriority(ctx, tx, priority)
	}

	now := s.now()
	var slaID *int64
	var respDue, resolDue *time.Time
	if sla != nil {
		v := sla.ID
		slaID = &v
		r1 := ComputeSLADeadline(now, sla.ResponseMinutes, sla.WorkingHoursOnly, sla.WorkStartHour, sla.WorkEndHour, sla.WorkDays)
		r2 := ComputeSLADeadline(now, sla.ResolutionMinutes, sla.WorkingHoursOnly, sla.WorkStartHour, sla.WorkEndHour, sla.WorkDays)
		respDue = &r1
		resolDue = &r2
	}

	ticketNo, err := s.nextDocNo(ctx, tx, "support_ticket", "TKT")
	if err != nil {
		return nil, err
	}
	createdBy := userID
	tk := &model.ERPSupportTicket{
		TicketNo:        ticketNo,
		Subject:         strings.TrimSpace(in.Subject),
		Category:        category,
		Priority:        priority,
		Status:          "open",
		CustomerID:      in.CustomerID,
		TradeOrderID:    in.TradeOrderID,
		ProjectID:       in.ProjectID,
		SLAID:           slaID,
		AssigneeID:      in.AssigneeID,
		ReporterName:    strings.TrimSpace(in.ReporterName),
		ReporterContact: strings.TrimSpace(in.ReporterContact),
		ResponseDueAt:   respDue,
		ResolutionDueAt: resolDue,
		SLAStatus:       "on_track",
		Description:     strings.TrimSpace(in.Description),
		ResolutionNotes: strings.TrimSpace(in.ResolutionNotes),
		Attachments:     opsDedupePositiveIDs(in.Attachments),
		CustomFields:    in.CustomFields,
		CreatedBy:       &createdBy,
	}
	id, err := s.repo.CreateSupportTicketTx(ctx, tx, tk)
	if err != nil {
		return nil, err
	}
	if tk.TradeOrderID != nil && *tk.TradeOrderID > 0 {
		s.recordLink(ctx, tx, "trade_order", *tk.TradeOrderID, "", "support_ticket", id, ticketNo, "after_sales", userID)
	}
	if tk.ProjectID != nil && *tk.ProjectID > 0 {
		s.recordLink(ctx, tx, "project", *tk.ProjectID, "", "support_ticket", id, ticketNo, "project_support", userID)
	}
	s.logActivity(ctx, tx, "support_ticket", id, "system", fmt.Sprintf("创建售后工单 %s（优先级：%s）", ticketNo, priority), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetSupportTicket(ctx, id)
}

func (s *ERPOpsService) UpdateSupportTicket(ctx context.Context, userID, realUserID, id int64, in *model.ERPSupportTicketInput) (*model.ERPSupportTicket, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Subject) == "" {
		return nil, fmt.Errorf("%w: 工单参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetSupportTicket(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 售后工单不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	upd := &model.ERPSupportTicket{
		Subject:         strings.TrimSpace(in.Subject),
		Category:        normalizeSupportCategory(opsNonEmptyOr(in.Category, existing.Category)),
		Priority:        normalizeOpsPriority(opsNonEmptyOr(in.Priority, existing.Priority)),
		CustomerID:      in.CustomerID,
		TradeOrderID:    in.TradeOrderID,
		ProjectID:       in.ProjectID,
		SLAID:           in.SLAID,
		AssigneeID:      in.AssigneeID,
		ReporterName:    strings.TrimSpace(in.ReporterName),
		ReporterContact: strings.TrimSpace(in.ReporterContact),
		Description:     strings.TrimSpace(in.Description),
		ResolutionNotes: strings.TrimSpace(in.ResolutionNotes),
		Attachments:     opsDedupePositiveIDs(in.Attachments),
		CustomFields:    in.CustomFields,
	}
	if err := s.repo.UpdateSupportTicketTx(ctx, tx, id, upd); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "support_ticket", id, "field_change", "更新售后工单信息", userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetSupportTicket(ctx, id)
}

func (s *ERPOpsService) TransitionSupportTicketStatus(ctx context.Context, userID, realUserID, id int64, in *model.ERPSupportTicketStatusInput) (*model.ERPSupportTicket, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Status) == "" {
		return nil, fmt.Errorf("%w: 目标状态不能为空", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	tk, err := s.repo.GetSupportTicket(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 售后工单不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	prevStatus := tk.Status
	pausedSec, err := ApplyTicketStatusTransition(tk, in.Status, s.now())
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.ResolutionNotes) != "" {
		tk.ResolutionNotes = strings.TrimSpace(in.ResolutionNotes)
	}
	if err := s.repo.UpdateSupportTicketTransitionTx(ctx, tx, tk); err != nil {
		return nil, err
	}
	msg := fmt.Sprintf("状态变更：%s → %s", prevStatus, tk.Status)
	if pausedSec > 0 {
		msg += fmt.Sprintf("（本次挂起 %d 秒，SLA 截止时间已自动顺延）", pausedSec)
	}
	if strings.TrimSpace(in.Comment) != "" {
		msg += " · " + strings.TrimSpace(in.Comment)
	}
	s.logActivity(ctx, tx, "support_ticket", id, "status_change", msg, userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetSupportTicket(ctx, id)
}

func (s *ERPOpsService) DeleteSupportTicket(id int64) error {
	err := s.repo.DeleteSupportTicket(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 售后工单不存在", ErrERPNotFound)
	}
	return err
}

// ============================================================================
// Warranty & RMA (1-Click Customer Credit Entry & WMS Return)
// ============================================================================

func (s *ERPOpsService) ListWarrantyRMAs(f model.ERPRMAFilter) ([]model.ERPWarrantyRMA, int64, error) {
	return s.repo.ListWarrantyRMAs(f)
}

func (s *ERPOpsService) GetWarrantyRMA(ctx context.Context, id int64) (*model.ERPWarrantyRMA, error) {
	r, err := s.repo.GetWarrantyRMA(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: RMA 单不存在", ErrERPNotFound)
	}
	return r, err
}

func (s *ERPOpsService) CreateWarrantyRMA(ctx context.Context, userID, realUserID int64, in *model.ERPWarrantyRMAInput) (*model.ERPWarrantyRMA, error) {
	if in == nil || strings.TrimSpace(in.ItemName) == "" {
		return nil, fmt.Errorf("%w: 退换货品名不能为空", ErrERPInvalidInput)
	}
	qty := in.Qty
	if qty <= 0 {
		qty = 1
	}
	warrantyStatus := normalizeWarrantyStatus(in.WarrantyStatus, in.WarrantyExpiry, s.now())
	rmaType := normalizeRMAType(in.RMAType)
	status := normalizeRMAStatus(in.Status)
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "USD"
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	rmaNo, err := s.nextDocNo(ctx, tx, "warranty_rma", "RMA")
	if err != nil {
		return nil, err
	}
	createdBy := userID
	rma := &model.ERPWarrantyRMA{
		RMANo:            rmaNo,
		TicketID:         in.TicketID,
		CustomerID:       in.CustomerID,
		TradeOrderID:     in.TradeOrderID,
		ItemID:           in.ItemID,
		WarehouseID:      in.WarehouseID,
		ItemSKU:          strings.TrimSpace(in.ItemSKU),
		ItemName:         strings.TrimSpace(in.ItemName),
		SerialOrBatchNo:  strings.TrimSpace(in.SerialOrBatchNo),
		Qty:              qty,
		WarrantyStatus:   warrantyStatus,
		WarrantyExpiry:   strings.TrimSpace(in.WarrantyExpiry),
		RMAType:          rmaType,
		ReturnTrackingNo: strings.TrimSpace(in.ReturnTrackingNo),
		Status:           status,
		Currency:         currency,
		CreditAmount:     math.Max(0, in.CreditAmount),
		UnitCost:         math.Max(0, in.UnitCost),
		FaultDescription: strings.TrimSpace(in.FaultDescription),
		ResolutionNotes:  strings.TrimSpace(in.ResolutionNotes),
		CreatedBy:        &createdBy,
	}
	id, err := s.repo.CreateWarrantyRMATx(ctx, tx, rma)
	if err != nil {
		return nil, err
	}
	if rma.TradeOrderID != nil && *rma.TradeOrderID > 0 {
		s.recordLink(ctx, tx, "trade_order", *rma.TradeOrderID, "", "warranty_rma", id, rmaNo, "rma_return", userID)
	}
	if rma.TicketID != nil && *rma.TicketID > 0 {
		s.recordLink(ctx, tx, "support_ticket", *rma.TicketID, "", "warranty_rma", id, rmaNo, "ticket_rma", userID)
	}
	s.logActivity(ctx, tx, "warranty_rma", id, "system", fmt.Sprintf("创建保修/RMA 单 %s（%s × %.2f）", rmaNo, rma.ItemName, rma.Qty), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetWarrantyRMA(ctx, nil, id)
}

func (s *ERPOpsService) UpdateWarrantyRMA(ctx context.Context, userID, realUserID, id int64, in *model.ERPWarrantyRMAInput) (*model.ERPWarrantyRMA, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.ItemName) == "" {
		return nil, fmt.Errorf("%w: RMA 参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	existing, err := s.repo.GetWarrantyRMA(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: RMA 单不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	qty := in.Qty
	if qty <= 0 {
		qty = existing.Qty
	}
	upd := &model.ERPWarrantyRMA{
		TicketID:         in.TicketID,
		CustomerID:       in.CustomerID,
		TradeOrderID:     in.TradeOrderID,
		ItemID:           in.ItemID,
		WarehouseID:      in.WarehouseID,
		ItemSKU:          strings.TrimSpace(in.ItemSKU),
		ItemName:         strings.TrimSpace(in.ItemName),
		SerialOrBatchNo:  strings.TrimSpace(in.SerialOrBatchNo),
		Qty:              qty,
		WarrantyStatus:   normalizeWarrantyStatus(opsNonEmptyOr(in.WarrantyStatus, existing.WarrantyStatus), in.WarrantyExpiry, s.now()),
		WarrantyExpiry:   strings.TrimSpace(in.WarrantyExpiry),
		RMAType:          normalizeRMAType(opsNonEmptyOr(in.RMAType, existing.RMAType)),
		ReturnTrackingNo: strings.TrimSpace(in.ReturnTrackingNo),
		Status:           normalizeRMAStatus(opsNonEmptyOr(in.Status, existing.Status)),
		Currency:         strings.ToUpper(opsNonEmptyOr(in.Currency, existing.Currency)),
		CreditAmount:     math.Max(0, in.CreditAmount),
		UnitCost:         math.Max(0, in.UnitCost),
		FaultDescription: strings.TrimSpace(in.FaultDescription),
		ResolutionNotes:  strings.TrimSpace(in.ResolutionNotes),
	}
	if err := s.repo.UpdateWarrantyRMATx(ctx, tx, id, upd); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "warranty_rma", id, "field_change", "更新保修/RMA 信息", userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetWarrantyRMA(ctx, nil, id)
}

// ResolveWarrantyRMA resolves an RMA (replacement/repair/refund/credit) and optionally:
// 1. Writes a customer store credit entry into `trade_customer_credit_entries`
// 2. Posts a return stock receipt into WMS via `WMSStockPoster.PostStockMoveTx`
// all inside one atomic PostgreSQL transaction.
func (s *ERPOpsService) ResolveWarrantyRMA(ctx context.Context, userID, realUserID, id int64, in *model.ERPRMAResolveInput) (*model.ERPWarrantyRMA, error) {
	if id <= 0 || in == nil {
		return nil, fmt.Errorf("%w: RMA 办结参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	rma, err := s.repo.GetWarrantyRMA(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: RMA 单不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if rma.Status == "resolved" {
		return nil, fmt.Errorf("%w: 该 RMA 单已完成处理，请勿重复办结", ErrERPInvalidInput)
	}

	rmaType := normalizeRMAType(opsNonEmptyOr(in.RMAType, rma.RMAType))
	rma.RMAType = rmaType
	if strings.TrimSpace(in.Currency) != "" {
		rma.Currency = strings.ToUpper(strings.TrimSpace(in.Currency))
	}
	if in.CreditAmount > 0 {
		rma.CreditAmount = opsRound4(in.CreditAmount)
	}
	if in.ItemID != nil && *in.ItemID > 0 {
		rma.ItemID = in.ItemID
	}
	if in.WarehouseID != nil && *in.WarehouseID > 0 {
		rma.WarehouseID = in.WarehouseID
	}
	if in.UnitCost > 0 {
		rma.UnitCost = opsRound4(in.UnitCost)
	}
	if strings.TrimSpace(in.ResolutionNotes) != "" {
		rma.ResolutionNotes = strings.TrimSpace(in.ResolutionNotes)
	}

	// 1. Write customer credit entry into existing trade_customer_credit_entries
	shouldCredit := in.CreateCreditEntry || (rmaType == "credit" && rma.CreditAmount > 0)
	if shouldCredit {
		if rma.CustomerID == nil || *rma.CustomerID <= 0 {
			return nil, fmt.Errorf("%w: 转为客户挂账余额需要关联客户档案", ErrERPInvalidInput)
		}
		if rma.CreditAmount <= 0 {
			return nil, fmt.Errorf("%w: 挂账金额必须大于 0", ErrERPInvalidInput)
		}
		note := fmt.Sprintf("售后 RMA 退换挂账 %s（%s）", rma.RMANo, rma.ItemName)
		if rma.ResolutionNotes != "" {
			note += "：" + rma.ResolutionNotes
		}
		creditID, err := s.repo.CreateCustomerCreditEntryTx(ctx, tx, *rma.CustomerID, rma.TradeOrderID, opsNonEmptyOr(rma.Currency, "USD"), rma.CreditAmount, note, userID)
		if err != nil {
			return nil, fmt.Errorf("写入客户挂账余额失败: %w", err)
		}
		rma.LinkedCreditEntryID = &creditID
	}

	// 2. Post WMS stock return receipt via WMSStockPoster
	if in.CreateWMSReturn {
		if s.wms == nil {
			return nil, fmt.Errorf("%w: WMS 仓储过账服务未装配，无法直接执行退货入库", ErrERPInvalidInput)
		}
		if rma.ItemID == nil || *rma.ItemID <= 0 || rma.WarehouseID == nil || *rma.WarehouseID <= 0 {
			return nil, fmt.Errorf("%w: 退货入库需要指定物料 ID 与退回仓库 ID", ErrERPInvalidInput)
		}
		unitCost := rma.UnitCost
		if unitCost <= 0 {
			if valRate, vErr := s.wms.GetItemValuationRate(ctx, *rma.ItemID, *rma.WarehouseID); vErr == nil && valRate > 0 {
				unitCost = valRate
			}
		}
		moveRes, err := s.wms.PostStockMoveTx(ctx, tx, model.WMSStockMoveRequest{
			PostingAt:    s.now(),
			VoucherType:  "warranty_rma",
			VoucherID:    rma.ID,
			VoucherNo:    rma.RMANo,
			ItemID:       *rma.ItemID,
			WarehouseID:  *rma.WarehouseID,
			QtyDelta:     rma.Qty,
			IncomingRate: unitCost,
			BatchNo:      rma.SerialOrBatchNo,
			ActorID:      userID,
			Notes:        fmt.Sprintf("售后 RMA 退货入库 %s", rma.RMANo),
		})
		if err != nil {
			return nil, fmt.Errorf("WMS 退货入库过账失败: %w", err)
		}
		if moveRes != nil && moveRes.LedgerID > 0 {
			lid := moveRes.LedgerID
			rma.LinkedStockLedgerID = &lid
		}
	}

	now := s.now()
	resolvedBy := userID
	rma.Status = "resolved"
	rma.ResolvedBy = &resolvedBy
	rma.ResolvedAt = &now

	if err := s.repo.ResolveWarrantyRMATx(ctx, tx, rma); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "warranty_rma", id, "status_change", fmt.Sprintf("RMA %s 已办结（方式：%s）", rma.RMANo, rma.RMAType), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetWarrantyRMA(ctx, nil, id)
}

func (s *ERPOpsService) DeleteWarrantyRMA(id int64) error {
	err := s.repo.DeleteWarrantyRMA(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: RMA 单不存在", ErrERPNotFound)
	}
	return err
}

// ============================================================================
// Maintenance Schedules & Support Dashboard
// ============================================================================

func (s *ERPOpsService) ListMaintenanceSchedules(status string) ([]model.ERPMaintenanceSchedule, error) {
	return s.repo.ListMaintenanceSchedules(status)
}

func (s *ERPOpsService) CreateMaintenanceSchedule(ctx context.Context, userID int64, in *model.ERPMaintenanceScheduleInput) (*model.ERPMaintenanceSchedule, error) {
	if in == nil || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 维保计划名称不能为空", ErrERPInvalidInput)
	}
	freq, days := normalizeMaintFrequency(in.Frequency, in.IntervalDays)
	startDate := strings.TrimSpace(in.StartDate)
	if startDate == "" {
		startDate = s.now().Format("2006-01-02")
	}
	nextVisit := strings.TrimSpace(in.NextVisitDate)
	if nextVisit == "" {
		if t, err := time.Parse("2006-01-02", startDate); err == nil {
			nextVisit = t.AddDate(0, 0, days).Format("2006-01-02")
		} else {
			nextVisit = startDate
		}
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	schedNo, err := s.nextDocNo(ctx, tx, "maintenance_schedule", "MS")
	if err != nil {
		return nil, err
	}
	createdBy := userID
	m := &model.ERPMaintenanceSchedule{
		ScheduleNo:    schedNo,
		Title:         strings.TrimSpace(in.Title),
		CustomerID:    in.CustomerID,
		TradeOrderID:  in.TradeOrderID,
		ProjectID:     in.ProjectID,
		ItemSKU:       strings.TrimSpace(in.ItemSKU),
		ItemName:      strings.TrimSpace(in.ItemName),
		SerialNo:      strings.TrimSpace(in.SerialNo),
		Frequency:     freq,
		IntervalDays:  days,
		StartDate:     startDate,
		EndDate:       strings.TrimSpace(in.EndDate),
		NextVisitDate: nextVisit,
		AssigneeID:    in.AssigneeID,
		Status:        normalizeMaintStatus(in.Status),
		Notes:         strings.TrimSpace(in.Notes),
		CreatedBy:     &createdBy,
	}
	id, err := s.repo.CreateMaintenanceScheduleTx(ctx, tx, m)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetMaintenanceSchedule(ctx, nil, id)
}

func (s *ERPOpsService) UpdateMaintenanceSchedule(ctx context.Context, id int64, in *model.ERPMaintenanceScheduleInput) (*model.ERPMaintenanceSchedule, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 维保计划参数无效", ErrERPInvalidInput)
	}
	existing, err := s.repo.GetMaintenanceSchedule(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 维保计划不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	freq, days := normalizeMaintFrequency(opsNonEmptyOr(in.Frequency, existing.Frequency), in.IntervalDays)
	existing.Title = strings.TrimSpace(in.Title)
	existing.CustomerID = in.CustomerID
	existing.TradeOrderID = in.TradeOrderID
	existing.ProjectID = in.ProjectID
	existing.ItemSKU = strings.TrimSpace(in.ItemSKU)
	existing.ItemName = strings.TrimSpace(in.ItemName)
	existing.SerialNo = strings.TrimSpace(in.SerialNo)
	existing.Frequency = freq
	existing.IntervalDays = days
	if strings.TrimSpace(in.StartDate) != "" {
		existing.StartDate = strings.TrimSpace(in.StartDate)
	}
	existing.EndDate = strings.TrimSpace(in.EndDate)
	if strings.TrimSpace(in.NextVisitDate) != "" {
		existing.NextVisitDate = strings.TrimSpace(in.NextVisitDate)
	}
	existing.AssigneeID = in.AssigneeID
	if strings.TrimSpace(in.Status) != "" {
		existing.Status = normalizeMaintStatus(in.Status)
	}
	existing.Notes = strings.TrimSpace(in.Notes)
	if err := s.repo.UpdateMaintenanceSchedule(id, existing); err != nil {
		return nil, err
	}
	return s.repo.GetMaintenanceSchedule(ctx, nil, id)
}

func (s *ERPOpsService) CompleteMaintenanceVisit(ctx context.Context, userID, id int64, in *model.ERPMaintenanceCompleteVisitInput) (*model.ERPMaintenanceSchedule, error) {
	existing, err := s.repo.GetMaintenanceSchedule(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 维保计划不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	visitDate := s.now().Format("2006-01-02")
	result := "正常完成"
	notes := ""
	if in != nil {
		if strings.TrimSpace(in.VisitDate) != "" {
			visitDate = strings.TrimSpace(in.VisitDate)
		}
		if strings.TrimSpace(in.Result) != "" {
			result = strings.TrimSpace(in.Result)
		}
		notes = strings.TrimSpace(in.Notes)
	}
	existing.VisitLogs = append(existing.VisitLogs, model.ERPMaintenanceVisitLog{
		VisitDate:   visitDate,
		CompletedBy: userID,
		Result:      result,
		Notes:       notes,
	})
	existing.LastVisitDate = visitDate
	if t, err := time.Parse("2006-01-02", visitDate); err == nil {
		existing.NextVisitDate = t.AddDate(0, 0, existing.IntervalDays).Format("2006-01-02")
	}
	if err := s.repo.UpdateMaintenanceSchedule(id, existing); err != nil {
		return nil, err
	}
	return s.repo.GetMaintenanceSchedule(ctx, nil, id)
}

func (s *ERPOpsService) DeleteMaintenanceSchedule(id int64) error {
	err := s.repo.DeleteMaintenanceSchedule(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 维保计划不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) GetSupportDashboard(ctx context.Context) (*model.ERPSupportDashboard, error) {
	return s.repo.GetSupportDashboard(ctx)
}

// ============================================================================
// 3. HR: Designations, Employees (Strict Salary/Bank Redaction), Leave & Attendance
// ============================================================================

// CanViewHRSensitiveFields returns true ONLY for `admin` or `hr_manager` roles.
func (s *ERPOpsService) CanViewHRSensitiveFields(userID int64) bool {
	if userID <= 0 || s.roleRepo == nil {
		return false
	}
	roles, err := s.roleRepo.GetUserRoles(userID)
	if err != nil {
		return false
	}
	for _, r := range roles {
		code := strings.ToLower(strings.TrimSpace(r.Code))
		if code == "admin" || code == "hr_manager" {
			return true
		}
	}
	return false
}

// RedactEmployeeForUser strictly hides `base_salary_monthly` and `bank_account_no`
// for anyone who is not an admin or hr_manager.
func RedactEmployeeForUser(emp *model.ERPHREmployee, canViewSensitive bool) {
	if emp == nil {
		return
	}
	if canViewSensitive {
		emp.SalaryRedacted = false
		return
	}
	emp.BaseSalaryMonthly = nil
	emp.BankAccountNo = ""
	emp.SalaryRedacted = true
}

func (s *ERPOpsService) ListDesignations(enabledOnly bool) ([]model.ERPHRDesignation, error) {
	return s.repo.ListDesignations(enabledOnly)
}

func (s *ERPOpsService) CreateDesignation(in *model.ERPHRDesignationInput) (*model.ERPHRDesignation, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 岗位编码与名称不能为空", ErrERPInvalidInput)
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	lvl := in.Level
	if lvl <= 0 {
		lvl = 1
	}
	return s.repo.CreateDesignation(&model.ERPHRDesignation{
		Code:        strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:        strings.TrimSpace(in.Name),
		Level:       lvl,
		Description: strings.TrimSpace(in.Description),
		Enabled:     en,
	})
}

func (s *ERPOpsService) UpdateDesignation(id int64, in *model.ERPHRDesignationInput) (*model.ERPHRDesignation, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 岗位参数无效", ErrERPInvalidInput)
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	out, err := s.repo.UpdateDesignation(id, &model.ERPHRDesignation{
		Code:        strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:        strings.TrimSpace(in.Name),
		Level:       in.Level,
		Description: strings.TrimSpace(in.Description),
		Enabled:     en,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 岗位不存在", ErrERPNotFound)
	}
	return out, err
}

func (s *ERPOpsService) DeleteDesignation(id int64) error {
	err := s.repo.DeleteDesignation(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 岗位不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) ListEmployees(userID int64, f model.ERPHREmployeeFilter) ([]model.ERPHREmployee, int64, error) {
	list, total, err := s.repo.ListEmployees(f)
	if err != nil {
		return nil, 0, err
	}
	canSee := s.CanViewHRSensitiveFields(userID)
	for i := range list {
		RedactEmployeeForUser(&list[i], canSee)
	}
	return list, total, nil
}

func (s *ERPOpsService) GetEmployee(ctx context.Context, userID, id int64) (*model.ERPHREmployee, error) {
	emp, err := s.repo.GetEmployee(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 员工档案不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	RedactEmployeeForUser(emp, s.CanViewHRSensitiveFields(userID))
	return emp, nil
}

func (s *ERPOpsService) CreateEmployee(ctx context.Context, userID, realUserID int64, in *model.ERPHREmployeeInput) (*model.ERPHREmployee, error) {
	if in == nil || strings.TrimSpace(in.FullName) == "" {
		return nil, fmt.Errorf("%w: 员工姓名不能为空", ErrERPInvalidInput)
	}
	canSensitive := s.CanViewHRSensitiveFields(userID)

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	empNo := strings.TrimSpace(in.EmployeeNo)
	if empNo == "" {
		empNo, err = s.nextDocNo(ctx, tx, "employee", "EMP")
		if err != nil {
			return nil, err
		}
	}

	var salary *float64
	bankAccountNo := ""
	if canSensitive {
		salary = in.BaseSalaryMonthly
		bankAccountNo = strings.TrimSpace(in.BankAccountNo)
	}
	createdBy := userID
	emp := &model.ERPHREmployee{
		EmployeeNo:        empNo,
		UserID:            in.UserID,
		FullName:          strings.TrimSpace(in.FullName),
		Gender:            normalizeGender(in.Gender),
		Phone:             strings.TrimSpace(in.Phone),
		WorkEmail:         strings.TrimSpace(in.WorkEmail),
		DepartmentID:      in.DepartmentID,
		DesignationID:     in.DesignationID,
		ReportsToID:       in.ReportsToID,
		EmploymentType:    normalizeEmploymentType(in.EmploymentType),
		Status:            normalizeEmployeeStatus(in.Status),
		JoinDate:          strings.TrimSpace(in.JoinDate),
		ConfirmationDate:  strings.TrimSpace(in.ConfirmationDate),
		ContractEndDate:   strings.TrimSpace(in.ContractEndDate),
		ResignDate:        strings.TrimSpace(in.ResignDate),
		BankName:          strings.TrimSpace(in.BankName),
		BankAccountNo:     bankAccountNo,
		EmergencyContact:  strings.TrimSpace(in.EmergencyContact),
		EmergencyPhone:    strings.TrimSpace(in.EmergencyPhone),
		BaseSalaryMonthly: salary,
		Currency:          strings.ToUpper(opsNonEmptyOr(in.Currency, "CNY")),
		CustomFields:      in.CustomFields,
		Notes:             strings.TrimSpace(in.Notes),
		CreatedBy:         &createdBy,
	}
	id, err := s.repo.CreateEmployeeTx(ctx, tx, emp)
	if err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "employee", id, "system", fmt.Sprintf("新建员工档案 %s「%s」", empNo, emp.FullName), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetEmployee(ctx, userID, id)
}

func (s *ERPOpsService) UpdateEmployee(ctx context.Context, userID, realUserID, id int64, in *model.ERPHREmployeeInput) (*model.ERPHREmployee, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.FullName) == "" {
		return nil, fmt.Errorf("%w: 员工参数无效", ErrERPInvalidInput)
	}
	if in.ReportsToID != nil && *in.ReportsToID == id {
		return nil, fmt.Errorf("%w: 直属上级不能设置为本人", ErrERPInvalidInput)
	}
	canSensitive := s.CanViewHRSensitiveFields(userID)
	emp := &model.ERPHREmployee{
		UserID:            in.UserID,
		FullName:          strings.TrimSpace(in.FullName),
		Gender:            normalizeGender(in.Gender),
		Phone:             strings.TrimSpace(in.Phone),
		WorkEmail:         strings.TrimSpace(in.WorkEmail),
		DepartmentID:      in.DepartmentID,
		DesignationID:     in.DesignationID,
		ReportsToID:       in.ReportsToID,
		EmploymentType:    normalizeEmploymentType(in.EmploymentType),
		Status:            normalizeEmployeeStatus(in.Status),
		JoinDate:          strings.TrimSpace(in.JoinDate),
		ConfirmationDate:  strings.TrimSpace(in.ConfirmationDate),
		ContractEndDate:   strings.TrimSpace(in.ContractEndDate),
		ResignDate:        strings.TrimSpace(in.ResignDate),
		BankName:          strings.TrimSpace(in.BankName),
		BankAccountNo:     strings.TrimSpace(in.BankAccountNo),
		EmergencyContact:  strings.TrimSpace(in.EmergencyContact),
		EmergencyPhone:    strings.TrimSpace(in.EmergencyPhone),
		BaseSalaryMonthly: in.BaseSalaryMonthly,
		Currency:          strings.ToUpper(opsNonEmptyOr(in.Currency, "CNY")),
		CustomFields:      in.CustomFields,
		Notes:             strings.TrimSpace(in.Notes),
	}
	if err := s.repo.UpdateEmployee(id, emp, canSensitive); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 员工档案不存在", ErrERPNotFound)
		}
		return nil, err
	}
	s.logActivity(ctx, nil, "employee", id, "field_change", fmt.Sprintf("更新员工档案「%s」", emp.FullName), userID, realUserID)
	return s.GetEmployee(ctx, userID, id)
}

func (s *ERPOpsService) DeleteEmployee(id int64) error {
	err := s.repo.DeleteEmployee(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 员工档案不存在", ErrERPNotFound)
	}
	return err
}

// SyncEmployeesFromUsers 1-click imports all active `users` and their primary
// `department_members` department into `erp_hr_employees` idempotently.
func (s *ERPOpsService) SyncEmployeesFromUsers(ctx context.Context, userID, realUserID int64) (*model.ERPHRSyncUsersResult, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	users, err := s.repo.ListUsersForEmployeeSyncTx(ctx, tx)
	if err != nil {
		return nil, err
	}

	res := &model.ERPHRSyncUsersResult{
		TotalUsers:       len(users),
		CreatedEmployees: []model.ERPHREmployee{},
	}
	canSee := s.CanViewHRSensitiveFields(userID)
	createdIDs := make([]int64, 0)

	for _, u := range users {
		if u.HasEmployee {
			res.SkippedCount++
			continue
		}
		empNo, err := s.nextDocNo(ctx, tx, "employee", "EMP")
		if err != nil {
			return nil, err
		}
		uid := u.UserID
		actor := userID
		id, err := s.repo.CreateEmployeeTx(ctx, tx, &model.ERPHREmployee{
			EmployeeNo:     empNo,
			UserID:         &uid,
			FullName:       opsNonEmptyOr(u.Username, fmt.Sprintf("员工-%d", u.UserID)),
			Gender:         "unspecified",
			WorkEmail:      u.Email,
			DepartmentID:   u.DepartmentID,
			EmploymentType: "full_time",
			Status:         "active",
			JoinDate:       u.JoinDate,
			Currency:       "CNY",
			CreatedBy:      &actor,
		})
		if err != nil {
			return nil, err
		}
		createdIDs = append(createdIDs, id)
		res.CreatedCount++
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	for _, cid := range createdIDs {
		if emp, err := s.repo.GetEmployee(ctx, nil, cid); err == nil && emp != nil {
			RedactEmployeeForUser(emp, canSee)
			res.CreatedEmployees = append(res.CreatedEmployees, *emp)
		}
	}
	return res, nil
}

// ============================================================================
// Leave Types, Leave Applications (Overlap + Quota + Workflow + Attendance)
// ============================================================================

func (s *ERPOpsService) ListLeaveTypes(enabledOnly bool) ([]model.ERPHRLeaveType, error) {
	return s.repo.ListLeaveTypes(enabledOnly)
}

func (s *ERPOpsService) CreateLeaveType(in *model.ERPHRLeaveTypeInput) (*model.ERPHRLeaveType, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 假期编码与名称不能为空", ErrERPInvalidInput)
	}
	isPaid, reqAppr, en := true, true, true
	if in.IsPaid != nil {
		isPaid = *in.IsPaid
	}
	if in.RequiresApproval != nil {
		reqAppr = *in.RequiresApproval
	}
	if in.Enabled != nil {
		en = *in.Enabled
	}
	return s.repo.CreateLeaveType(&model.ERPHRLeaveType{
		Code:              strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:              strings.TrimSpace(in.Name),
		AnnualQuotaDays:   math.Max(0, in.AnnualQuotaDays),
		IsPaid:            isPaid,
		AllowCarryForward: in.AllowCarryForward,
		RequiresApproval:  reqAppr,
		Enabled:           en,
		Description:       strings.TrimSpace(in.Description),
	})
}

func (s *ERPOpsService) UpdateLeaveType(id int64, in *model.ERPHRLeaveTypeInput) (*model.ERPHRLeaveType, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 假期类型参数无效", ErrERPInvalidInput)
	}
	isPaid, reqAppr, en := true, true, true
	if in.IsPaid != nil {
		isPaid = *in.IsPaid
	}
	if in.RequiresApproval != nil {
		reqAppr = *in.RequiresApproval
	}
	if in.Enabled != nil {
		en = *in.Enabled
	}
	out, err := s.repo.UpdateLeaveType(id, &model.ERPHRLeaveType{
		Code:              strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:              strings.TrimSpace(in.Name),
		AnnualQuotaDays:   math.Max(0, in.AnnualQuotaDays),
		IsPaid:            isPaid,
		AllowCarryForward: in.AllowCarryForward,
		RequiresApproval:  reqAppr,
		Enabled:           en,
		Description:       strings.TrimSpace(in.Description),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 假期类型不存在", ErrERPNotFound)
	}
	return out, err
}

func (s *ERPOpsService) DeleteLeaveType(id int64) error {
	err := s.repo.DeleteLeaveType(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 假期类型不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) ListLeaveApplications(f model.ERPHRLeaveFilter) ([]model.ERPHRLeaveApplication, int64, error) {
	return s.repo.ListLeaveApplications(f)
}

func (s *ERPOpsService) GetLeaveApplication(ctx context.Context, id int64) (*model.ERPHRLeaveApplication, error) {
	app, err := s.repo.GetLeaveApplication(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 请假申请不存在", ErrERPNotFound)
	}
	return app, err
}

func (s *ERPOpsService) GetEmployeeLeaveBalances(ctx context.Context, userID, employeeID int64, year int) ([]model.ERPHRLeaveBalance, error) {
	if year <= 0 {
		year = s.now().Year()
	}
	if employeeID <= 0 {
		emp, err := s.repo.GetEmployeeByUserID(ctx, nil, userID)
		if err != nil {
			return nil, err
		}
		if emp == nil {
			return []model.ERPHRLeaveBalance{}, nil
		}
		employeeID = emp.ID
	}
	return s.repo.GetEmployeeLeaveBalances(employeeID, year)
}

func (s *ERPOpsService) validateLeaveOverlapAndQuotaTx(ctx context.Context, tx *sql.Tx, employeeID, leaveTypeID int64, startDate, endDate string, days float64, excludeID int64) (*model.ERPHRLeaveType, error) {
	st, err := time.Parse("2006-01-02", startDate)
	if err != nil {
		return nil, fmt.Errorf("%w: 开始日期格式须为 YYYY-MM-DD", ErrERPInvalidInput)
	}
	et, err := time.Parse("2006-01-02", endDate)
	if err != nil {
		return nil, fmt.Errorf("%w: 结束日期格式须为 YYYY-MM-DD", ErrERPInvalidInput)
	}
	if et.Before(st) {
		return nil, fmt.Errorf("%w: 结束日期不能早于开始日期", ErrERPInvalidInput)
	}
	if days <= 0 {
		return nil, fmt.Errorf("%w: 请假天数必须大于 0", ErrERPInvalidInput)
	}

	lt, err := s.repo.GetLeaveType(ctx, tx, leaveTypeID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 假期类型不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	overlaps, err := s.repo.HasOverlappingLeaveTx(ctx, tx, employeeID, startDate, endDate, excludeID)
	if err != nil {
		return nil, err
	}
	if overlaps {
		return nil, fmt.Errorf("%w: 该员工在 %s 至 %s 期间已存在重叠的请假申请", ErrERPInvalidInput, startDate, endDate)
	}

	if lt.AnnualQuotaDays > 0 {
		used, err := s.repo.SumEmployeeLeaveDaysForYearTx(ctx, tx, employeeID, leaveTypeID, st.Year(), excludeID)
		if err != nil {
			return nil, err
		}
		if used+days > lt.AnnualQuotaDays+0.001 {
			rem := math.Max(0, lt.AnnualQuotaDays-used)
			return nil, fmt.Errorf("%w: 「%s」年度剩余额度不足（年度额度 %.1f 天，已用/审批中 %.1f 天，剩余 %.1f 天，本次申请 %.1f 天）",
				ErrERPInvalidInput, lt.Name, lt.AnnualQuotaDays, used, rem, days)
		}
	}
	return lt, nil
}

func (s *ERPOpsService) CreateLeaveApplication(ctx context.Context, userID, realUserID int64, in *model.ERPHRLeaveApplicationInput) (*model.ERPHRLeaveApplication, error) {
	if in == nil || in.LeaveTypeID <= 0 {
		return nil, fmt.Errorf("%w: 假期类型不能为空", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	employeeID := in.EmployeeID
	var emp *model.ERPHREmployee
	if employeeID <= 0 {
		emp, err = s.repo.GetEmployeeByUserID(ctx, tx, userID)
		if err != nil {
			return nil, err
		}
		if emp == nil {
			return nil, fmt.Errorf("%w: 当前登录账号尚未绑定员工档案，请先在员工档案中同步建档", ErrERPInvalidInput)
		}
		employeeID = emp.ID
	} else {
		emp, err = s.repo.GetEmployee(ctx, tx, employeeID)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 员工档案不存在", ErrERPNotFound)
		}
		if err != nil {
			return nil, err
		}
	}

	startStr := strings.TrimSpace(in.StartDate)
	endStr := strings.TrimSpace(in.EndDate)
	days := in.Days
	if days <= 0 {
		if st, err1 := time.Parse("2006-01-02", startStr); err1 == nil {
			if et, err2 := time.Parse("2006-01-02", endStr); err2 == nil && !et.Before(st) {
				days = float64(int(et.Sub(st).Hours()/24) + 1)
			}
		}
	}
	lt, err := s.validateLeaveOverlapAndQuotaTx(ctx, tx, employeeID, in.LeaveTypeID, startStr, endStr, days, 0)
	if err != nil {
		return nil, err
	}

	appNo, err := s.nextDocNo(ctx, tx, "leave_application", "LV")
	if err != nil {
		return nil, err
	}
	createdBy := userID
	app := &model.ERPHRLeaveApplication{
		ApplicationNo: appNo,
		EmployeeID:    employeeID,
		LeaveTypeID:   in.LeaveTypeID,
		StartDate:     startStr,
		EndDate:       endStr,
		Days:          days,
		Reason:        strings.TrimSpace(in.Reason),
		Status:        "draft",
		CreatedBy:     &createdBy,
	}
	id, err := s.repo.CreateLeaveApplicationTx(ctx, tx, app)
	if err != nil {
		return nil, err
	}
	app.ID = id

	if in.AutoSubmit {
		if err := s.submitLeaveApplicationInnerTx(ctx, tx, app, emp, lt, userID, realUserID); err != nil {
			return nil, err
		}
	} else {
		s.logActivity(ctx, tx, "leave_application", id, "system", fmt.Sprintf("创建请假申请 %s（%s %.1f 天）", appNo, lt.Name, days), userID, realUserID)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLeaveApplication(ctx, nil, id)
}

func (s *ERPOpsService) submitLeaveApplicationInnerTx(
	ctx context.Context,
	tx *sql.Tx,
	app *model.ERPHRLeaveApplication,
	emp *model.ERPHREmployee,
	lt *model.ERPHRLeaveType,
	userID, realUserID int64,
) error {
	if !lt.RequiresApproval {
		approver := userID
		if err := s.repo.UpdateLeaveApplicationDecisionTx(ctx, tx, app.ID, "approved", &approver, nil, "无需审批自动通过"); err != nil {
			return err
		}
		if err := s.repo.MarkAttendanceLeaveRangeTx(ctx, tx, app.EmployeeID, app.ID, app.StartDate, app.EndDate, fmt.Sprintf("%s (%s)", lt.Name, app.ApplicationNo), userID); err != nil {
			return err
		}
		s.logActivity(ctx, tx, "leave_application", app.ID, "status_change", "请假申请已自动批准并写入考勤", userID, realUserID)
		return nil
	}

	// Evaluate enterprise approval workflow into `/tasks`
	var wfInstID *int64
	if s.platform != nil {
		daysVal := app.Days
		evalRes, err := s.platform.EvaluateWorkflow(ctx, tx, model.ERPWorkflowEvalInput{
			Doctype:      "leave_application",
			DocID:        app.ID,
			DocNo:        app.ApplicationNo,
			DocTitle:     fmt.Sprintf("%s 申请%s（%.1f天）", emp.FullName, lt.Name, app.Days),
			DocAmount:    &daysVal,
			DocCurrency:  "DAY",
			DepartmentID: emp.DepartmentID,
			SubmittedBy:  userID,
			Snapshot: map[string]any{
				"days":            app.Days,
				"leave_type_code": lt.Code,
				"leave_type_name": lt.Name,
				"employee_id":     app.EmployeeID,
			},
		})
		if err != nil {
			return err
		}
		if evalRes != nil && evalRes.RequiresApproval && evalRes.InstanceID > 0 {
			instID := evalRes.InstanceID
			wfInstID = &instID
		}
	}

	if err := s.repo.UpdateLeaveApplicationDecisionTx(ctx, tx, app.ID, "pending_approval", nil, wfInstID, ""); err != nil {
		return err
	}
	s.logActivity(ctx, tx, "leave_application", app.ID, "status_change", fmt.Sprintf("提交请假申请 %s 进入审批流", app.ApplicationNo), userID, realUserID)
	return nil
}

func (s *ERPOpsService) SubmitLeaveApplication(ctx context.Context, userID, realUserID, id int64) (*model.ERPHRLeaveApplication, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	app, err := s.repo.GetLeaveApplication(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 请假申请不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if app.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的请假申请可以提交", ErrERPInvalidInput)
	}
	lt, err := s.validateLeaveOverlapAndQuotaTx(ctx, tx, app.EmployeeID, app.LeaveTypeID, app.StartDate, app.EndDate, app.Days, app.ID)
	if err != nil {
		return nil, err
	}
	emp, err := s.repo.GetEmployee(ctx, tx, app.EmployeeID)
	if err != nil {
		return nil, err
	}
	if err := s.submitLeaveApplicationInnerTx(ctx, tx, app, emp, lt, userID, realUserID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLeaveApplication(ctx, nil, id)
}

func (s *ERPOpsService) DecideLeaveApplication(ctx context.Context, userID, realUserID, id int64, in *model.ERPHRLeaveDecisionInput) (*model.ERPHRLeaveApplication, error) {
	if id <= 0 || in == nil {
		return nil, fmt.Errorf("%w: 审批参数无效", ErrERPInvalidInput)
	}
	decision := strings.ToLower(strings.TrimSpace(in.Decision))
	if decision != "approve" && decision != "reject" {
		return nil, fmt.Errorf("%w: 审批决定仅支持 approve 或 reject", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if err := s.applyLeaveDecisionTx(ctx, tx, id, decision == "approve", userID, realUserID, strings.TrimSpace(in.Comment)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetLeaveApplication(ctx, nil, id)
}

func (s *ERPOpsService) applyLeaveDecisionTx(ctx context.Context, tx *sql.Tx, leaveID int64, approved bool, actorID, realActorID int64, comment string) error {
	app, err := s.repo.GetLeaveApplication(ctx, tx, leaveID)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 请假申请不存在", ErrERPNotFound)
	}
	if err != nil {
		return err
	}
	if app.Status != "pending_approval" && app.Status != "draft" {
		return fmt.Errorf("%w: 请假申请已处理（当前状态：%s）", ErrERPInvalidInput, app.Status)
	}

	nextStatus := "rejected"
	if approved {
		nextStatus = "approved"
	}
	approver := actorID
	if err := s.repo.UpdateLeaveApplicationDecisionTx(ctx, tx, leaveID, nextStatus, &approver, nil, comment); err != nil {
		return err
	}

	// Auto-mark attendance as `leave` across [start_date..end_date] when approved!
	if approved {
		note := fmt.Sprintf("%s (%s)", opsNonEmptyOr(app.LeaveTypeName, "请假"), app.ApplicationNo)
		if err := s.repo.MarkAttendanceLeaveRangeTx(ctx, tx, app.EmployeeID, app.ID, app.StartDate, app.EndDate, note, actorID); err != nil {
			return fmt.Errorf("自动写入请假考勤失败: %w", err)
		}
	}

	actionLabel := "驳回"
	if approved {
		actionLabel = "批准（已自动同步考勤为请假）"
	}
	s.logActivity(ctx, tx, "leave_application", leaveID, "approval", fmt.Sprintf("请假申请 %s 已%s", app.ApplicationNo, actionLabel), actorID, realActorID)
	return nil
}

func (s *ERPOpsService) DeleteLeaveApplication(id int64) error {
	err := s.repo.DeleteLeaveApplication(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 仅草稿/已驳回/已取消的请假申请允许删除", ErrERPInvalidInput)
	}
	return err
}

// ============================================================================
// HR Attendance Check-In / Check-Out & Monthly Summary
// ============================================================================

func (s *ERPOpsService) ListAttendance(f model.ERPHRAttendanceFilter) ([]model.ERPHRAttendance, int64, error) {
	return s.repo.ListAttendance(f)
}

func (s *ERPOpsService) resolveAttendanceEmployeeIDTx(ctx context.Context, tx *sql.Tx, userID, requestedEmployeeID int64) (int64, error) {
	if requestedEmployeeID > 0 {
		if s.CanViewHRSensitiveFields(userID) {
			return requestedEmployeeID, nil
		}
		emp, err := s.repo.GetEmployeeByUserID(ctx, tx, userID)
		if err != nil {
			return 0, err
		}
		if emp != nil && emp.ID == requestedEmployeeID {
			return requestedEmployeeID, nil
		}
		return 0, fmt.Errorf("%w: 仅管理员或人事主管可代他人打卡", ErrERPPermissionDenied)
	}
	emp, err := s.repo.GetEmployeeByUserID(ctx, tx, userID)
	if err != nil {
		return 0, err
	}
	if emp == nil {
		return 0, fmt.Errorf("%w: 当前登录账号未关联员工档案，请先执行「一键同步员工档案」", ErrERPInvalidInput)
	}
	return emp.ID, nil
}

func (s *ERPOpsService) CheckInAttendance(ctx context.Context, userID int64, in *model.ERPHRAttendanceCheckInput) (*model.ERPHRAttendance, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var reqEmpID int64
	workDate, reqStatus, note := "", "", ""
	if in != nil {
		reqEmpID = in.EmployeeID
		workDate = strings.TrimSpace(in.WorkDate)
		reqStatus = strings.ToLower(strings.TrimSpace(in.Status))
		note = strings.TrimSpace(in.Note)
	}
	empID, err := s.resolveAttendanceEmployeeIDTx(ctx, tx, userID, reqEmpID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if workDate == "" {
		workDate = now.Format("2006-01-02")
	}

	status := "present"
	if reqStatus == "remote" {
		status = "remote"
	} else if now.Hour() > 9 || (now.Hour() == 9 && now.Minute() > 30) {
		status = "late"
	}
	if _, err := s.repo.UpsertAttendanceCheckInTx(ctx, tx, empID, workDate, now, status, note, userID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAttendanceByEmployeeDateTx(ctx, nil, empID, workDate)
}

func (s *ERPOpsService) CheckOutAttendance(ctx context.Context, userID int64, in *model.ERPHRAttendanceCheckInput) (*model.ERPHRAttendance, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var reqEmpID int64
	workDate, note := "", ""
	if in != nil {
		reqEmpID = in.EmployeeID
		workDate = strings.TrimSpace(in.WorkDate)
		note = strings.TrimSpace(in.Note)
	}
	empID, err := s.resolveAttendanceEmployeeIDTx(ctx, tx, userID, reqEmpID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if workDate == "" {
		workDate = now.Format("2006-01-02")
	}

	existing, err := s.repo.GetAttendanceByEmployeeDateTx(ctx, tx, empID, workDate)
	if err != nil {
		return nil, err
	}
	if existing == nil || existing.CheckInAt == nil {
		return nil, fmt.Errorf("%w: 当日尚未签到，请先执行上班打卡", ErrERPInvalidInput)
	}

	hours := opsRound2(math.Max(0, now.Sub(*existing.CheckInAt).Hours()))
	status := existing.Status
	if status == "present" && hours < 8.0 && now.Hour() < 18 {
		status = "early_leave"
	}
	if err := s.repo.UpdateAttendanceCheckOutTx(ctx, tx, existing.ID, now, hours, status, note); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.repo.GetAttendanceByEmployeeDateTx(ctx, nil, empID, workDate)
}

func (s *ERPOpsService) GetAttendanceMonthlySummary(month string, departmentID int64) (*model.ERPHRAttendanceMonthlySummary, error) {
	m := strings.TrimSpace(month)
	if m == "" {
		m = s.now().Format("2006-01")
	}
	return s.repo.GetAttendanceMonthlySummary(m, departmentID)
}

func (s *ERPOpsService) GetHRDashboard(ctx context.Context) (*model.ERPHRDashboard, error) {
	return s.repo.GetHRDashboard(ctx)
}

// ============================================================================
// 4. Fixed Assets, Straight-Line / DDB / WDV Depreciation & Monthly GL Posting
// ============================================================================

// GenerateDepreciationSchedule computes the full monthly depreciation schedule
// for `straight_line`, `double_declining`, or `wdv` methods.
// Guarantees: SUM(depr_amount) == round2(purchaseAmount - openingAccumDepr - salvageValue)
// and final net_value_after == round2(salvageValue).
func GenerateDepreciationSchedule(
	purchaseAmount float64,
	salvageValue float64,
	openingAccumDepr float64,
	method string,
	usefulLifeMonths int,
	availableDate time.Time,
) ([]model.ERPAssetDepreciationSchedule, error) {
	if purchaseAmount < 0 || salvageValue < 0 || openingAccumDepr < 0 {
		return nil, fmt.Errorf("%w: 资产原值、净残值与期初累计折旧不能为负", ErrERPInvalidInput)
	}
	if salvageValue > purchaseAmount {
		return nil, fmt.Errorf("%w: 预计净残值不能大于资产原值", ErrERPInvalidInput)
	}
	m := strings.ToLower(strings.TrimSpace(method))
	if m == "" {
		m = "straight_line"
	}
	if m == "none" || usefulLifeMonths <= 0 {
		return []model.ERPAssetDepreciationSchedule{}, nil
	}
	if m != "straight_line" && m != "double_declining" && m != "wdv" {
		return nil, fmt.Errorf("%w: 不支持的折旧方法 %q（可选：straight_line / double_declining / wdv / none）", ErrERPInvalidInput, method)
	}

	bookValue := opsRound2(purchaseAmount - openingAccumDepr)
	salvage := opsRound2(salvageValue)
	depreciableBase := opsRound2(bookValue - salvage)
	if depreciableBase <= 0 {
		return []model.ERPAssetDepreciationSchedule{}, nil
	}

	accum := opsRound2(openingAccumDepr)
	schedules := make([]model.ERPAssetDepreciationSchedule, 0, usefulLifeMonths)

	lifeYears := float64(usefulLifeMonths) / 12.0
	if lifeYears <= 0 {
		lifeYears = 1
	}

	// WDV annual rate: r = 1 - (salvage / purchaseAmount)^(1 / lifeYears)
	wdvAnnualRate := 1.5 / lifeYears
	if salvage > 0 && purchaseAmount > 0 && salvage < purchaseAmount {
		wdvAnnualRate = 1.0 - math.Pow(salvage/purchaseAmount, 1.0/lifeYears)
	}
	if wdvAnnualRate < 0.05 {
		wdvAnnualRate = 0.05
	}
	if wdvAnnualRate > 0.90 {
		wdvAnnualRate = 0.90
	}

	baseMonthlySL := opsRound2(depreciableBase / float64(usefulLifeMonths))
	ddbMonthlyRate := math.Min(1.0, 2.0/float64(usefulLifeMonths))
	yearOpeningBook := bookValue
	switchedToSL := false
	switchedMonthlyAmt := 0.0

	for i := 1; i <= usefulLifeMonths; i++ {
		remMonths := usefulLifeMonths - i + 1
		remainingDepreciable := opsRound2(bookValue - salvage)
		if remainingDepreciable <= 0 {
			break
		}

		// Period date = last day of month (availableDate + (i-1) months)
		periodMonthStart := time.Date(availableDate.Year(), availableDate.Month()+time.Month(i-1), 1, 0, 0, 0, 0, time.UTC)
		periodMonthEnd := periodMonthStart.AddDate(0, 1, -1)

		var amt float64
		if remMonths == 1 {
			amt = remainingDepreciable
		} else {
			switch m {
			case "straight_line":
				amt = baseMonthlySL
			case "double_declining":
				if !switchedToSL {
					ddbAmt := opsRound2(bookValue * ddbMonthlyRate)
					slRemAmt := opsRound2(remainingDepreciable / float64(remMonths))
					// Per CAS / GAAP: switch to straight-line in final 24 months or when SL >= DDB
					if remMonths <= 24 || slRemAmt >= ddbAmt {
						switchedToSL = true
						switchedMonthlyAmt = slRemAmt
						amt = switchedMonthlyAmt
					} else {
						amt = ddbAmt
					}
				} else {
					amt = switchedMonthlyAmt
				}
			case "wdv":
				if (i-1)%12 == 0 {
					yearOpeningBook = bookValue
				}
				amt = opsRound2(yearOpeningBook * wdvAnnualRate / 12.0)
				if amt <= 0 {
					amt = opsRound2(remainingDepreciable / float64(remMonths))
				}
			}
		}

		if amt > remainingDepreciable {
			amt = remainingDepreciable
		}
		if amt < 0 {
			amt = 0
		}

		accum = opsRound2(accum + amt)
		bookValue = opsRound2(bookValue - amt)

		schedules = append(schedules, model.ERPAssetDepreciationSchedule{
			PeriodNo:       i,
			ScheduleDate:   periodMonthEnd.Format("2006-01-02"),
			Period:         periodMonthStart.Format("2006-01"),
			DeprAmount:     amt,
			AccumDeprAfter: accum,
			NetValueAfter:  bookValue,
			Status:         "scheduled",
		})
	}
	return schedules, nil
}

func (s *ERPOpsService) ListAssetCategories(enabledOnly bool) ([]model.ERPAssetCategory, error) {
	return s.repo.ListAssetCategories(enabledOnly)
}

func (s *ERPOpsService) CreateAssetCategory(in *model.ERPAssetCategoryInput) (*model.ERPAssetCategory, error) {
	if in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 资产分类编码与名称不能为空", ErrERPInvalidInput)
	}
	method := normalizeDeprMethod(in.DepreciationMethod)
	life := in.UsefulLifeMonths
	if life <= 0 && method != "none" {
		life = 36
	}
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	return s.repo.CreateAssetCategory(&model.ERPAssetCategory{
		Code:                   strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:                   strings.TrimSpace(in.Name),
		DepreciationMethod:     method,
		UsefulLifeMonths:       life,
		SalvageRatePct:         opsClampPct(in.SalvageRatePct),
		AssetAccountID:         in.AssetAccountID,
		AccumDeprAccountID:     in.AccumDeprAccountID,
		DeprExpenseAccountID:   in.DeprExpenseAccountID,
		AssetAccountCode:       opsNonEmptyOr(in.AssetAccountCode, "1601"),
		AccumDeprAccountCode:   opsNonEmptyOr(in.AccumDeprAccountCode, "1602"),
		DeprExpenseAccountCode: opsNonEmptyOr(in.DeprExpenseAccountCode, "6602"),
		Enabled:                en,
		Description:            strings.TrimSpace(in.Description),
	})
}

func (s *ERPOpsService) UpdateAssetCategory(id int64, in *model.ERPAssetCategoryInput) (*model.ERPAssetCategory, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Code) == "" || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 资产分类参数无效", ErrERPInvalidInput)
	}
	method := normalizeDeprMethod(in.DepreciationMethod)
	en := true
	if in.Enabled != nil {
		en = *in.Enabled
	}
	out, err := s.repo.UpdateAssetCategory(id, &model.ERPAssetCategory{
		Code:                   strings.ToUpper(strings.TrimSpace(in.Code)),
		Name:                   strings.TrimSpace(in.Name),
		DepreciationMethod:     method,
		UsefulLifeMonths:       in.UsefulLifeMonths,
		SalvageRatePct:         opsClampPct(in.SalvageRatePct),
		AssetAccountID:         in.AssetAccountID,
		AccumDeprAccountID:     in.AccumDeprAccountID,
		DeprExpenseAccountID:   in.DeprExpenseAccountID,
		AssetAccountCode:       opsNonEmptyOr(in.AssetAccountCode, "1601"),
		AccumDeprAccountCode:   opsNonEmptyOr(in.AccumDeprAccountCode, "1602"),
		DeprExpenseAccountCode: opsNonEmptyOr(in.DeprExpenseAccountCode, "6602"),
		Enabled:                en,
		Description:            strings.TrimSpace(in.Description),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 资产分类不存在", ErrERPNotFound)
	}
	return out, err
}

func (s *ERPOpsService) DeleteAssetCategory(id int64) error {
	err := s.repo.DeleteAssetCategory(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 资产分类不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) ListAssets(f model.ERPAssetFilter) ([]model.ERPAsset, int64, error) {
	return s.repo.ListAssets(f)
}

func (s *ERPOpsService) GetAsset(ctx context.Context, id int64) (*model.ERPAsset, error) {
	a, err := s.repo.GetAsset(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 固定资产不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	scheds, err := s.repo.ListAssetDepreciationSchedules(ctx, nil, id, "", "")
	if err == nil {
		a.Schedules = scheds
	}
	return a, nil
}

func (s *ERPOpsService) CreateAsset(ctx context.Context, userID, realUserID int64, in *model.ERPAssetInput) (*model.ERPAsset, error) {
	if in == nil || strings.TrimSpace(in.Name) == "" || in.CategoryID <= 0 || in.PurchaseAmount <= 0 {
		return nil, fmt.Errorf("%w: 资产名称、分类与原值必须有效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	cat, err := s.repo.GetAssetCategory(ctx, tx, in.CategoryID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 资产分类不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	method := normalizeDeprMethod(opsNonEmptyOr(in.DepreciationMethod, cat.DepreciationMethod))
	life := in.UsefulLifeMonths
	if life <= 0 {
		life = cat.UsefulLifeMonths
	}
	salvage := opsRound2(in.PurchaseAmount * cat.SalvageRatePct / 100.0)
	if in.SalvageValue != nil {
		salvage = opsRound2(math.Max(0, *in.SalvageValue))
	}
	if salvage > in.PurchaseAmount {
		return nil, fmt.Errorf("%w: 预计净残值不能大于资产原值", ErrERPInvalidInput)
	}
	openingAccum := opsRound2(math.Max(0, in.OpeningAccumDepr))
	netBook := opsRound2(math.Max(0, in.PurchaseAmount-openingAccum))

	purchDate := opsNonEmptyOr(in.PurchaseDate, s.now().Format("2006-01-02"))
	availDate := opsNonEmptyOr(in.AvailableDate, purchDate)

	assetNo := strings.TrimSpace(in.AssetNo)
	if assetNo == "" {
		assetNo, err = s.nextDocNo(ctx, tx, "asset", "AST")
		if err != nil {
			return nil, err
		}
	}

	createdBy := userID
	asset := &model.ERPAsset{
		AssetNo:            assetNo,
		Name:               strings.TrimSpace(in.Name),
		CategoryID:         in.CategoryID,
		PurchaseDate:       purchDate,
		AvailableDate:      availDate,
		PurchaseAmount:     opsRound2(in.PurchaseAmount),
		SalvageValue:       salvage,
		OpeningAccumDepr:   openingAccum,
		AccumDepr:          openingAccum,
		NetBookValue:       netBook,
		DepreciationMethod: method,
		UsefulLifeMonths:   life,
		Location:           strings.TrimSpace(in.Location),
		DepartmentID:       in.DepartmentID,
		CostCenterID:       in.CostCenterID,
		CustodianUserID:    in.CustodianUserID,
		SupplierID:         in.SupplierID,
		APBillID:           in.APBillID,
		SerialNo:           strings.TrimSpace(in.SerialNo),
		Status:             "draft",
		CustomFields:       in.CustomFields,
		Notes:              strings.TrimSpace(in.Notes),
		CreatedBy:          &createdBy,
	}
	id, err := s.repo.CreateAssetTx(ctx, tx, asset)
	if err != nil {
		return nil, err
	}
	if asset.APBillID != nil && *asset.APBillID > 0 {
		s.recordLink(ctx, tx, "ap_bill", *asset.APBillID, "", "asset", id, assetNo, "asset_purchase", userID)
	}
	s.logActivity(ctx, tx, "asset", id, "system", fmt.Sprintf("新建固定资产 %s「%s」（原值 %.2f）", assetNo, asset.Name, asset.PurchaseAmount), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetAsset(ctx, id)
}

func (s *ERPOpsService) UpdateAsset(ctx context.Context, userID, realUserID, id int64, in *model.ERPAssetInput) (*model.ERPAsset, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Name) == "" {
		return nil, fmt.Errorf("%w: 固定资产参数无效", ErrERPInvalidInput)
	}
	existing, err := s.repo.GetAsset(ctx, nil, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 固定资产不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	upd := *existing
	upd.Name = strings.TrimSpace(in.Name)
	upd.Location = strings.TrimSpace(in.Location)
	upd.DepartmentID = in.DepartmentID
	upd.CostCenterID = in.CostCenterID
	upd.CustodianUserID = in.CustodianUserID
	upd.SupplierID = in.SupplierID
	upd.APBillID = in.APBillID
	upd.SerialNo = strings.TrimSpace(in.SerialNo)
	upd.CustomFields = in.CustomFields
	upd.Notes = strings.TrimSpace(in.Notes)

	// Financial valuation fields are editable only while in draft
	if existing.Status == "draft" {
		if in.CategoryID > 0 {
			upd.CategoryID = in.CategoryID
		}
		if in.PurchaseDate != "" {
			upd.PurchaseDate = strings.TrimSpace(in.PurchaseDate)
		}
		if in.AvailableDate != "" {
			upd.AvailableDate = strings.TrimSpace(in.AvailableDate)
		}
		if in.PurchaseAmount > 0 {
			upd.PurchaseAmount = opsRound2(in.PurchaseAmount)
		}
		if in.SalvageValue != nil {
			upd.SalvageValue = opsRound2(math.Max(0, *in.SalvageValue))
		}
		upd.OpeningAccumDepr = opsRound2(math.Max(0, in.OpeningAccumDepr))
		upd.AccumDepr = upd.OpeningAccumDepr
		upd.NetBookValue = opsRound2(math.Max(0, upd.PurchaseAmount-upd.OpeningAccumDepr))
		if in.DepreciationMethod != "" {
			upd.DepreciationMethod = normalizeDeprMethod(in.DepreciationMethod)
		}
		if in.UsefulLifeMonths > 0 {
			upd.UsefulLifeMonths = in.UsefulLifeMonths
		}
	}
	if err := s.repo.UpdateAsset(id, &upd); err != nil {
		return nil, err
	}
	s.logActivity(ctx, nil, "asset", id, "field_change", fmt.Sprintf("更新固定资产「%s」", upd.Name), userID, realUserID)
	return s.GetAsset(ctx, id)
}

func (s *ERPOpsService) DeleteAsset(id int64) error {
	err := s.repo.DeleteAsset(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 仅草稿状态的固定资产允许删除", ErrERPInvalidInput)
	}
	return err
}

// ActivateAsset activates a draft asset and auto-generates its full monthly depreciation schedule.
func (s *ERPOpsService) ActivateAsset(ctx context.Context, userID, realUserID, id int64) (*model.ERPAsset, error) {
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	asset, err := s.repo.GetAsset(ctx, tx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 固定资产不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}
	if asset.Status != "draft" {
		return nil, fmt.Errorf("%w: 仅草稿状态的资产可以激活（当前状态：%s）", ErrERPInvalidInput, asset.Status)
	}

	startDate, err := time.Parse("2006-01-02", opsNonEmptyOr(asset.AvailableDate, asset.PurchaseDate))
	if err != nil {
		startDate = s.now()
	}
	schedules, err := GenerateDepreciationSchedule(
		asset.PurchaseAmount,
		asset.SalvageValue,
		asset.OpeningAccumDepr,
		asset.DepreciationMethod,
		asset.UsefulLifeMonths,
		startDate,
	)
	if err != nil {
		return nil, err
	}

	if err := s.repo.ActivateAssetAndReplaceSchedulesTx(ctx, tx, id, schedules); err != nil {
		return nil, err
	}
	s.logActivity(ctx, tx, "asset", id, "status_change",
		fmt.Sprintf("激活固定资产 %s，自动生成 %d 期折旧计划（方法：%s）", asset.AssetNo, len(schedules), asset.DepreciationMethod),
		userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetAsset(ctx, id)
}

func (s *ERPOpsService) ListDepreciationSchedules(ctx context.Context, assetID int64, period, status string) ([]model.ERPAssetDepreciationSchedule, error) {
	return s.repo.ListAssetDepreciationSchedules(ctx, nil, assetID, strings.TrimSpace(period), strings.TrimSpace(status))
}

// RunMonthlyDepreciation posts all due `scheduled` depreciation rows for `period` (YYYY-MM)
// inside ONE PostgreSQL transaction, creating a balanced GL journal entry via `FinanceGLPoster.PostJournalTx`
// (Debit Depreciation Expense / Credit Accumulated Depreciation) and updating asset book values.
func (s *ERPOpsService) RunMonthlyDepreciation(ctx context.Context, userID, realUserID int64, period string) (*model.ERPAssetRunDepreciationResult, error) {
	p := strings.TrimSpace(period)
	if p == "" {
		p = s.now().Format("2006-01")
	}
	if _, err := time.Parse("2006-01", p); err != nil {
		return nil, fmt.Errorf("%w: 计提期间格式须为 YYYY-MM（例如 2026-04）", ErrERPInvalidInput)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	dueRows, err := s.repo.ListDueDepreciationSchedulesForUpdateTx(ctx, tx, p)
	if err != nil {
		return nil, err
	}
	if len(dueRows) == 0 {
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return &model.ERPAssetRunDepreciationResult{
			Period:         p,
			ProcessedCount: 0,
			Schedules:      []model.ERPAssetDepreciationSchedule{},
		}, nil
	}

	totalDepr := 0.0
	for _, r := range dueRows {
		totalDepr = opsRound2(totalDepr + r.Schedule.DeprAmount)
	}

	// Post single balanced GL journal entry via FinanceGLPoster inside the SAME transaction
	var journalIDPtr *int64
	if s.finance != nil && totalDepr > 0 {
		lines := make([]model.ERPJournalLineInput, 0, len(dueRows)*2)
		accountCache := map[string]int64{}

		resolveAcc := func(idPtr *int64, code, fallback string) (int64, string, error) {
			if idPtr != nil && *idPtr > 0 {
				return *idPtr, code, nil
			}
			c := opsNonEmptyOr(code, fallback)
			if cached, ok := accountCache[c]; ok {
				return cached, c, nil
			}
			accID, gErr := s.finance.GetAccountIDByCode(ctx, c)
			if gErr != nil && c != fallback {
				accID, gErr = s.finance.GetAccountIDByCode(ctx, fallback)
				c = fallback
			}
			if gErr != nil {
				return 0, c, fmt.Errorf("未找到会计科目 %s: %w", c, gErr)
			}
			accountCache[c] = accID
			return accID, c, nil
		}

		for _, row := range dueRows {
			amt := opsRound2(row.Schedule.DeprAmount)
			if amt <= 0 {
				continue
			}
			expAccID, expCode, err := resolveAcc(row.DeprExpenseAccountID, row.DeprExpenseAccountCode, "6602")
			if err != nil {
				return nil, err
			}
			accumAccID, accumCode, err := resolveAcc(row.AccumDeprAccountID, row.AccumDeprAccountCode, "1602")
			if err != nil {
				return nil, err
			}
			remark := fmt.Sprintf("计提 %s 固定资产折旧 · %s %s", p, row.Schedule.AssetNo, row.Schedule.AssetName)
			lines = append(lines,
				model.ERPJournalLineInput{
					AccountID:    expAccID,
					AccountCode:  expCode,
					CostCenterID: row.CostCenterID,
					Currency:     "CNY",
					ExchangeRate: 1,
					Debit:        amt,
					DebitBase:    amt,
					Remarks:      remark,
				},
				model.ERPJournalLineInput{
					AccountID:    accumAccID,
					AccountCode:  accumCode,
					CostCenterID: row.CostCenterID,
					Currency:     "CNY",
					ExchangeRate: 1,
					Credit:       amt,
					CreditBase:   amt,
					Remarks:      remark,
				},
			)
		}

		if len(lines) > 0 {
			monthStart, _ := time.Parse("2006-01", p)
			postingDate := monthStart.AddDate(0, 1, -1)
			jeID, err := s.finance.PostJournalTx(ctx, tx, model.ERPJournalPostRequest{
				PostingDate:  postingDate,
				VoucherType:  "depreciation",
				RefDoctype:   "asset_depreciation",
				RefNo:        "DEPR-" + p,
				Currency:     "CNY",
				ExchangeRate: 1,
				Remarks:      fmt.Sprintf("%s 固定资产月度折旧计提（共 %d 项资产）", p, len(dueRows)),
				Lines:        lines,
				ActorID:      userID,
				AutoSubmit:   true,
			})
			if err != nil {
				return nil, fmt.Errorf("月度折旧总账过账失败: %w", err)
			}
			journalIDPtr = &jeID
		}
	}

	processed := make([]model.ERPAssetDepreciationSchedule, 0, len(dueRows))
	now := s.now()
	for _, row := range dueRows {
		if err := s.repo.MarkDepreciationPostedTx(
			ctx, tx,
			row.Schedule.ID, row.Schedule.AssetID,
			journalIDPtr,
			row.Schedule.AccumDeprAfter, row.Schedule.NetValueAfter, row.SalvageValue,
		); err != nil {
			return nil, err
		}
		sc := row.Schedule
		sc.Status = "posted"
		sc.JournalEntryID = journalIDPtr
		sc.PostedAt = &now
		processed = append(processed, sc)

		s.logActivity(ctx, tx, "asset", row.Schedule.AssetID, "system",
			fmt.Sprintf("已计提 %s 折旧 %.2f（账面净值 %.2f）", p, sc.DeprAmount, sc.NetValueAfter),
			userID, realUserID)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &model.ERPAssetRunDepreciationResult{
		Period:          p,
		ProcessedCount:  len(processed),
		TotalDeprAmount: totalDepr,
		JournalEntryID:  journalIDPtr,
		Schedules:       processed,
	}, nil
}

// ============================================================================
// Asset Movements & Maintenance & Dashboard
// ============================================================================

func (s *ERPOpsService) ListAssetMovements(assetID int64) ([]model.ERPAssetMovement, error) {
	return s.repo.ListAssetMovements(assetID)
}

func (s *ERPOpsService) CreateAssetMovement(ctx context.Context, userID, realUserID int64, in *model.ERPAssetMovementInput) (*model.ERPAssetMovement, error) {
	if in == nil || in.AssetID <= 0 {
		return nil, fmt.Errorf("%w: 请选择固定资产", ErrERPInvalidInput)
	}
	mType := strings.ToLower(strings.TrimSpace(in.MovementType))
	if mType != "checkout" && mType != "transfer" && mType != "return" {
		return nil, fmt.Errorf("%w: 流转类型仅支持 checkout / transfer / return", ErrERPInvalidInput)
	}

	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	asset, err := s.repo.GetAsset(ctx, tx, in.AssetID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: 固定资产不存在", ErrERPNotFound)
	}
	if err != nil {
		return nil, err
	}

	movNo, err := s.nextDocNo(ctx, tx, "asset_movement", "AMV")
	if err != nil {
		return nil, err
	}
	movDate := opsNonEmptyOr(in.MovementDate, s.now().Format("2006-01-02"))
	toLoc := strings.TrimSpace(in.ToLocation)
	if toLoc == "" && mType != "return" {
		toLoc = asset.Location
	}
	toDept := in.ToDepartmentID
	toCust := in.ToCustodianID
	if mType == "return" {
		toCust = nil
		if toLoc == "" {
			toLoc = "资产库房"
		}
	}

	createdBy := userID
	mov := &model.ERPAssetMovement{
		MovementNo:       movNo,
		AssetID:          asset.ID,
		AssetNo:          asset.AssetNo,
		AssetName:        asset.Name,
		MovementType:     mType,
		MovementDate:     movDate,
		FromLocation:     asset.Location,
		ToLocation:       toLoc,
		FromDepartmentID: asset.DepartmentID,
		ToDepartmentID:   toDept,
		FromCustodianID:  asset.CustodianUserID,
		ToCustodianID:    toCust,
		Notes:            strings.TrimSpace(in.Notes),
		CreatedBy:        &createdBy,
	}
	id, err := s.repo.CreateAssetMovementTx(ctx, tx, mov)
	if err != nil {
		return nil, err
	}
	mov.ID = id
	s.logActivity(ctx, tx, "asset", asset.ID, "system", fmt.Sprintf("资产流转 %s（类型：%s，位置：%s → %s）", movNo, mType, mov.FromLocation, mov.ToLocation), userID, realUserID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return mov, nil
}

func (s *ERPOpsService) ListAssetMaintenance(assetID int64, status string) ([]model.ERPAssetMaintenance, error) {
	return s.repo.ListAssetMaintenance(assetID, status)
}

func (s *ERPOpsService) CreateAssetMaintenance(ctx context.Context, userID, realUserID int64, in *model.ERPAssetMaintenanceInput) (*model.ERPAssetMaintenance, error) {
	if in == nil || in.AssetID <= 0 || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 资产编号与维保标题不能为空", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	createdBy := userID
	m := &model.ERPAssetMaintenance{
		AssetID:         in.AssetID,
		MaintenanceType: normalizeAssetMaintType(in.MaintenanceType),
		Title:           strings.TrimSpace(in.Title),
		ScheduledDate:   strings.TrimSpace(in.ScheduledDate),
		CompletedDate:   strings.TrimSpace(in.CompletedDate),
		CostAmount:      math.Max(0, in.CostAmount),
		Currency:        strings.ToUpper(opsNonEmptyOr(in.Currency, "CNY")),
		VendorName:      strings.TrimSpace(in.VendorName),
		AssigneeID:      in.AssigneeID,
		Status:          normalizeAssetMaintStatus(in.Status),
		Notes:           strings.TrimSpace(in.Notes),
		CreatedBy:       &createdBy,
	}
	id, err := s.repo.CreateAssetMaintenanceTx(ctx, tx, m)
	if err != nil {
		return nil, err
	}
	m.ID = id
	s.logActivity(ctx, tx, "asset", m.AssetID, "system", fmt.Sprintf("登记资产维修保养「%s」（费用 %.2f）", m.Title, m.CostAmount), userID, realUserID)
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return m, nil
}

func (s *ERPOpsService) UpdateAssetMaintenance(ctx context.Context, userID, realUserID, id int64, in *model.ERPAssetMaintenanceInput) (*model.ERPAssetMaintenance, error) {
	if id <= 0 || in == nil || strings.TrimSpace(in.Title) == "" {
		return nil, fmt.Errorf("%w: 维修保养参数无效", ErrERPInvalidInput)
	}
	tx, err := s.repo.DB().BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	m := &model.ERPAssetMaintenance{
		ID:              id,
		AssetID:         in.AssetID,
		MaintenanceType: normalizeAssetMaintType(in.MaintenanceType),
		Title:           strings.TrimSpace(in.Title),
		ScheduledDate:   strings.TrimSpace(in.ScheduledDate),
		CompletedDate:   strings.TrimSpace(in.CompletedDate),
		CostAmount:      math.Max(0, in.CostAmount),
		Currency:        strings.ToUpper(opsNonEmptyOr(in.Currency, "CNY")),
		VendorName:      strings.TrimSpace(in.VendorName),
		AssigneeID:      in.AssigneeID,
		Status:          normalizeAssetMaintStatus(in.Status),
		Notes:           strings.TrimSpace(in.Notes),
	}
	if err := s.repo.UpdateAssetMaintenanceTx(ctx, tx, id, m); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: 维修保养记录不存在", ErrERPNotFound)
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return m, nil
}

func (s *ERPOpsService) DeleteAssetMaintenance(id int64) error {
	err := s.repo.DeleteAssetMaintenance(id)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: 维修保养记录不存在", ErrERPNotFound)
	}
	return err
}

func (s *ERPOpsService) GetAssetDashboard(ctx context.Context) (*model.ERPAssetDashboard, error) {
	return s.repo.GetAssetDashboard(ctx, s.now().Format("2006-01"))
}

// ============================================================================
// 5. Wave 3 Wiring Providers: Search, Workspace KPI & Leave Workflow Callback
// ============================================================================

// HandleWorkflowCallback implements ERPWorkflowCallback for HR leave approvals.
func (s *ERPOpsService) HandleWorkflowCallback(ctx context.Context, tx *sql.Tx, doctype string, docID int64, approved bool, actorID int64) error {
	dt := strings.TrimSpace(doctype)
	if dt != "leave_application" && dt != "leave_request" {
		return nil
	}
	comment := "审批流驳回"
	if approved {
		comment = "审批流通过"
	}
	return s.applyLeaveDecisionTx(ctx, tx, docID, approved, actorID, actorID, comment)
}

func (s *ERPOpsService) ProjectsSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	list, _, err := s.repo.ListProjects(model.ERPProjectFilter{Search: query, Page: 1, Size: limit})
	if err != nil || len(list) == 0 {
		return nil, err
	}
	items := make([]model.ERPSearchItem, 0, len(list))
	for _, p := range list {
		items = append(items, model.ERPSearchItem{
			ID:        strconv.FormatInt(p.ID, 10),
			Doctype:   "project",
			Title:     fmt.Sprintf("%s · %s", p.ProjectNo, p.Name),
			Subtitle:  fmt.Sprintf("进度 %.0f%% · 负责人：%s", p.ProgressPct, opsNonEmptyOr(p.ManagerName, "未指定")),
			Badge:     p.Status,
			BadgeTone: "info",
			ModuleKey: model.ERPModuleProjects,
			Href:      fmt.Sprintf("/erp/projects?tab=projects&id=%d", p.ID),
		})
	}
	return []model.ERPSearchGroup{{Category: "projects", Label: "项目管理", ModuleKey: model.ERPModuleProjects, Items: items}}, nil
}

func (s *ERPOpsService) SupportSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	groups := make([]model.ERPSearchGroup, 0, 2)
	if tickets, _, err := s.repo.ListSupportTickets(model.ERPSupportTicketFilter{Search: query, Page: 1, Size: limit}); err == nil && len(tickets) > 0 {
		items := make([]model.ERPSearchItem, 0, len(tickets))
		for _, tk := range tickets {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(tk.ID, 10),
				Doctype:   "support_ticket",
				Title:     fmt.Sprintf("%s · %s", tk.TicketNo, tk.Subject),
				Subtitle:  fmt.Sprintf("客户：%s · SLA：%s", opsNonEmptyOr(tk.CustomerName, "-"), tk.SLAStatus),
				Badge:     tk.Status,
				BadgeTone: "warning",
				ModuleKey: model.ERPModuleSupport,
				Href:      fmt.Sprintf("/erp/support?tab=tickets&id=%d", tk.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{Category: "support_tickets", Label: "售后工单", ModuleKey: model.ERPModuleSupport, Items: items})
	}
	if rmas, _, err := s.repo.ListWarrantyRMAs(model.ERPRMAFilter{Search: query, Page: 1, Size: limit}); err == nil && len(rmas) > 0 {
		items := make([]model.ERPSearchItem, 0, len(rmas))
		for _, r := range rmas {
			items = append(items, model.ERPSearchItem{
				ID:        strconv.FormatInt(r.ID, 10),
				Doctype:   "warranty_rma",
				Title:     fmt.Sprintf("%s · %s", r.RMANo, r.ItemName),
				Subtitle:  fmt.Sprintf("SKU：%s · 方式：%s", opsNonEmptyOr(r.ItemSKU, "-"), r.RMAType),
				Badge:     r.Status,
				BadgeTone: "info",
				ModuleKey: model.ERPModuleSupport,
				Href:      fmt.Sprintf("/erp/support?tab=rma&id=%d", r.ID),
			})
		}
		groups = append(groups, model.ERPSearchGroup{Category: "warranty_rmas", Label: "保修与 RMA", ModuleKey: model.ERPModuleSupport, Items: items})
	}
	return groups, nil
}

func (s *ERPOpsService) HRSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	list, _, err := s.ListEmployees(userID, model.ERPHREmployeeFilter{Search: query, Page: 1, Size: limit})
	if err != nil || len(list) == 0 {
		return nil, err
	}
	items := make([]model.ERPSearchItem, 0, len(list))
	for _, e := range list {
		items = append(items, model.ERPSearchItem{
			ID:        strconv.FormatInt(e.ID, 10),
			Doctype:   "employee",
			Title:     fmt.Sprintf("%s · %s", e.EmployeeNo, e.FullName),
			Subtitle:  fmt.Sprintf("%s · %s", opsNonEmptyOr(e.DepartmentName, "未分部门"), opsNonEmptyOr(e.DesignationName, "员工")),
			Badge:     e.Status,
			BadgeTone: "default",
			ModuleKey: model.ERPModuleHR,
			Href:      fmt.Sprintf("/erp/hr?tab=employees&id=%d", e.ID),
		})
	}
	return []model.ERPSearchGroup{{Category: "hr_employees", Label: "员工档案", ModuleKey: model.ERPModuleHR, Items: items}}, nil
}

func (s *ERPOpsService) AssetsSearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	list, _, err := s.repo.ListAssets(model.ERPAssetFilter{Search: query, Page: 1, Size: limit})
	if err != nil || len(list) == 0 {
		return nil, err
	}
	items := make([]model.ERPSearchItem, 0, len(list))
	for _, a := range list {
		items = append(items, model.ERPSearchItem{
			ID:        strconv.FormatInt(a.ID, 10),
			Doctype:   "asset",
			Title:     fmt.Sprintf("%s · %s", a.AssetNo, a.Name),
			Subtitle:  fmt.Sprintf("净值 ¥%.2f · 保管人：%s", a.NetBookValue, opsNonEmptyOr(a.CustodianName, "未领用")),
			Badge:     a.Status,
			BadgeTone: "default",
			ModuleKey: model.ERPModuleAssets,
			Href:      fmt.Sprintf("/erp/assets?tab=assets&id=%d", a.ID),
		})
	}
	return []model.ERPSearchGroup{{Category: "fixed_assets", Label: "固定资产", ModuleKey: model.ERPModuleAssets, Items: items}}, nil
}

// SearchProvider aggregates all enabled Wave 2E modules (convenience wrapper).
func (s *ERPOpsService) SearchProvider(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error) {
	out := make([]model.ERPSearchGroup, 0, 5)
	enabled := func(k string) bool { return s.platform == nil || s.platform.IsModuleEnabled(k) }
	if enabled(model.ERPModuleProjects) {
		if g, err := s.ProjectsSearchProvider(ctx, userID, query, limit); err == nil {
			out = append(out, g...)
		}
	}
	if enabled(model.ERPModuleSupport) {
		if g, err := s.SupportSearchProvider(ctx, userID, query, limit); err == nil {
			out = append(out, g...)
		}
	}
	if enabled(model.ERPModuleHR) {
		if g, err := s.HRSearchProvider(ctx, userID, query, limit); err == nil {
			out = append(out, g...)
		}
	}
	if enabled(model.ERPModuleAssets) {
		if g, err := s.AssetsSearchProvider(ctx, userID, query, limit); err == nil {
			out = append(out, g...)
		}
	}
	return out, nil
}

func (s *ERPOpsService) ProjectsKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.repo.GetProjectDashboard(ctx)
	if err != nil {
		return nil, nil, err
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID: "projects-active", Label: "进行中项目", ModuleKey: model.ERPModuleProjects,
			Value: float64(dash.ActiveProjects), FormattedValue: strconv.FormatInt(dash.ActiveProjects, 10),
			Unit: "个", Tone: "info", Href: "/erp/projects?tab=projects", Icon: "GanttChartSquare",
		},
	}
	alerts := []model.ERPWorkspaceQuickItem{}
	if dash.OverdueTasks > 0 {
		alerts = append(alerts, model.ERPWorkspaceQuickItem{
			ID: "projects-overdue-tasks", ListKey: "alerts",
			Title:     fmt.Sprintf("有 %d 项项目任务已逾期未完成", dash.OverdueTasks),
			Subtitle:  "请及时跟进里程碑与 WBS 进度",
			Badge:     "项目预警", BadgeTone: "warning",
			ModuleKey: model.ERPModuleProjects, Href: "/erp/projects?tab=projects",
		})
	}
	return cards, alerts, nil
}

func (s *ERPOpsService) SupportKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.repo.GetSupportDashboard(ctx)
	if err != nil {
		return nil, nil, err
	}
	openTotal := dash.OpenTickets + dash.InProgressTickets
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID: "support-open-tickets", Label: "待处理售后工单", ModuleKey: model.ERPModuleSupport,
			Value: float64(openTotal), FormattedValue: strconv.FormatInt(openTotal, 10),
			Unit: "单", Tone: "warning", Href: "/erp/support?tab=tickets", Icon: "Headphones",
		},
	}
	alerts := []model.ERPWorkspaceQuickItem{}
	if dash.BreachedTickets > 0 {
		alerts = append(alerts, model.ERPWorkspaceQuickItem{
			ID: "support-sla-breached", ListKey: "alerts",
			Title:     fmt.Sprintf("有 %d 张售后工单已超出 SLA 时效", dash.BreachedTickets),
			Subtitle:  fmt.Sprintf("当前 SLA 达标率 %.1f%%，请优先响应", dash.SLACompliancePct),
			Badge:     "SLA 违约", BadgeTone: "danger",
			ModuleKey: model.ERPModuleSupport, Href: "/erp/support?tab=tickets",
		})
	}
	return cards, alerts, nil
}

func (s *ERPOpsService) HRKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.repo.GetHRDashboard(ctx)
	if err != nil {
		return nil, nil, err
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID: "hr-active-employees", Label: "在职员工", ModuleKey: model.ERPModuleHR,
			Value: float64(dash.ActiveEmployees + dash.ProbationCount),
			FormattedValue: strconv.FormatInt(dash.ActiveEmployees+dash.ProbationCount, 10),
			Unit: "人", Tone: "default", Href: "/erp/hr?tab=employees", Icon: "UsersRound",
		},
	}
	alerts := []model.ERPWorkspaceQuickItem{}
	if dash.PendingLeaves > 0 {
		alerts = append(alerts, model.ERPWorkspaceQuickItem{
			ID: "hr-pending-leaves", ListKey: "approvals",
			Title:     fmt.Sprintf("有 %d 笔员工请假申请待审批", dash.PendingLeaves),
			Subtitle:  "批准后将自动更新员工考勤为请假状态",
			Badge:     "请假审批", BadgeTone: "warning",
			ModuleKey: model.ERPModuleHR, Href: "/erp/hr?tab=leaves",
		})
	}
	return cards, alerts, nil
}

func (s *ERPOpsService) AssetsKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	dash, err := s.GetAssetDashboard(ctx)
	if err != nil {
		return nil, nil, err
	}
	cards := []model.ERPWorkspaceNumberCard{
		{
			ID: "assets-net-book-value", Label: "固定资产净值", ModuleKey: model.ERPModuleAssets,
			Value: dash.TotalNetBookValue, FormattedValue: fmt.Sprintf("¥%.0f", dash.TotalNetBookValue),
			Tone: "default", Href: "/erp/assets?tab=assets", Icon: "HardDrive",
		},
	}
	alerts := []model.ERPWorkspaceQuickItem{}
	if dash.CurrentMonthDueCount > 0 {
		alerts = append(alerts, model.ERPWorkspaceQuickItem{
			ID: "assets-due-depr", ListKey: "alerts",
			Title:     fmt.Sprintf("本月待计提固定资产折旧 %d 项（合计 ¥%.2f）", dash.CurrentMonthDueCount, dash.CurrentMonthDueDepr),
			Subtitle:  "前往固定资产中心一键计提并生成总账凭证",
			Badge:     "月度折旧", BadgeTone: "info",
			ModuleKey: model.ERPModuleAssets, Href: "/erp/assets?tab=depreciation",
		})
	}
	return cards, alerts, nil
}

// WorkspaceKPIProvider aggregates KPIs across enabled Wave 2E modules.
func (s *ERPOpsService) WorkspaceKPIProvider(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error) {
	cards := make([]model.ERPWorkspaceNumberCard, 0, 4)
	items := make([]model.ERPWorkspaceQuickItem, 0, 4)
	enabled := func(k string) bool { return s.platform == nil || s.platform.IsModuleEnabled(k) }
	if enabled(model.ERPModuleProjects) {
		if c, q, err := s.ProjectsKPIProvider(ctx, userID); err == nil {
			cards, items = append(cards, c...), append(items, q...)
		}
	}
	if enabled(model.ERPModuleSupport) {
		if c, q, err := s.SupportKPIProvider(ctx, userID); err == nil {
			cards, items = append(cards, c...), append(items, q...)
		}
	}
	if enabled(model.ERPModuleHR) {
		if c, q, err := s.HRKPIProvider(ctx, userID); err == nil {
			cards, items = append(cards, c...), append(items, q...)
		}
	}
	if enabled(model.ERPModuleAssets) {
		if c, q, err := s.AssetsKPIProvider(ctx, userID); err == nil {
			cards, items = append(cards, c...), append(items, q...)
		}
	}
	return cards, items, nil
}

// ============================================================================
// Normalization & Utility Helpers
// ============================================================================

func opsNonEmptyOr(val, fallback string) string {
	if s := strings.TrimSpace(val); s != "" {
		return s
	}
	return fallback
}

func opsClampPct(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return opsRound2(v)
}

func opsDedupePositiveIDs(ids []int64) []int64 {
	if len(ids) == 0 {
		return []int64{}
	}
	seen := make(map[int64]bool, len(ids))
	out := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

func normalizeOpsPriority(p string) string {
	switch strings.ToLower(strings.TrimSpace(p)) {
	case "low", "normal", "high", "urgent":
		return strings.ToLower(strings.TrimSpace(p))
	default:
		return "normal"
	}
}

func normalizeProjectStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "planning", "active", "on_hold", "completed", "cancelled":
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return "planning"
	}
}

func normalizeProgressMethod(m string) string {
	switch strings.ToLower(strings.TrimSpace(m)) {
	case "manual", "task_count", "task_weight":
		return strings.ToLower(strings.TrimSpace(m))
	default:
		return "task_weight"
	}
}

func normalizeProjectTaskStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "todo", "in_progress", "review", "blocked", "done", "cancelled":
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return "todo"
	}
}

func normalizeSupportCategory(c string) string {
	switch strings.ToLower(strings.TrimSpace(c)) {
	case "quality", "logistics", "shortage", "technical", "billing", "rma", "general":
		return strings.ToLower(strings.TrimSpace(c))
	default:
		return "general"
	}
}

func normalizeSupportTicketStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "open", "in_progress", "on_hold", "resolved", "closed":
		return strings.ToLower(strings.TrimSpace(s))
	case "replied":
		return "in_progress"
	default:
		return ""
	}
}

func normalizeWarrantyStatus(s, expiry string, now time.Time) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "under_warranty", "out_of_warranty", "unknown":
		return strings.ToLower(strings.TrimSpace(s))
	}
	if strings.TrimSpace(expiry) != "" {
		if t, err := time.Parse("2006-01-02", strings.TrimSpace(expiry)); err == nil {
			if !now.After(t.Add(24 * time.Hour)) {
				return "under_warranty"
			}
			return "out_of_warranty"
		}
	}
	return "unknown"
}

func normalizeRMAType(t string) string {
	switch strings.ToLower(strings.TrimSpace(t)) {
	case "replacement", "repair", "refund", "credit":
		return strings.ToLower(strings.TrimSpace(t))
	case "replace":
		return "replacement"
	default:
		return "replacement"
	}
}

func normalizeRMAStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "requested", "approved", "goods_received", "inspecting", "resolved", "rejected":
		return strings.ToLower(strings.TrimSpace(s))
	case "completed":
		return "resolved"
	default:
		return "requested"
	}
}

func normalizeMaintFrequency(freq string, days int) (string, int) {
	switch strings.ToLower(strings.TrimSpace(freq)) {
	case "monthly":
		return "monthly", 30
	case "quarterly":
		return "quarterly", 90
	case "semi_annual":
		return "semi_annual", 180
	case "annual":
		return "annual", 365
	case "custom":
		if days <= 0 {
			days = 30
		}
		return "custom", days
	default:
		return "quarterly", 90
	}
}

func normalizeMaintStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "active", "paused", "completed", "cancelled":
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return "active"
	}
}

func normalizeGender(g string) string {
	switch strings.ToLower(strings.TrimSpace(g)) {
	case "male", "female", "other", "unspecified":
		return strings.ToLower(strings.TrimSpace(g))
	default:
		return "unspecified"
	}
}

func normalizeEmploymentType(t string) string {
	switch strings.ToLower(strings.TrimSpace(t)) {
	case "full_time", "part_time", "intern", "contractor":
		return strings.ToLower(strings.TrimSpace(t))
	default:
		return "full_time"
	}
}

func normalizeEmployeeStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "active", "probation", "on_leave", "resigned":
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return "active"
	}
}

func normalizeDeprMethod(m string) string {
	switch strings.ToLower(strings.TrimSpace(m)) {
	case "straight_line", "double_declining", "wdv", "none":
		return strings.ToLower(strings.TrimSpace(m))
	default:
		return "straight_line"
	}
}

func normalizeAssetMaintType(t string) string {
	switch strings.ToLower(strings.TrimSpace(t)) {
	case "preventive", "repair", "calibration", "inspection":
		return strings.ToLower(strings.TrimSpace(t))
	default:
		return "preventive"
	}
}

func normalizeAssetMaintStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "scheduled", "in_progress", "completed", "cancelled":
		return strings.ToLower(strings.TrimSpace(s))
	default:
		return "scheduled"
	}
}
