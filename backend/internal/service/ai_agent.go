package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"yaerp/internal/model"
)

type ToolFunc func(userID int64, args map[string]any) (*toolExecutionResult, error)

type toolExecutionResult struct {
	Data              any
	TouchedSheetIDs   []int64
	ChangedSheetIDs   []int64
	ResourcesChanged  bool
	Summary           string
	PendingOperations []SpreadsheetOperation
	PendingERPPlan    *ERPPendingPlan
}

type openAIToolDefinition struct {
	Type     string             `json:"type"`
	Function openAIToolFunction `json:"function"`
}

type openAIToolFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
	Strict      bool           `json:"strict,omitempty"`
}

type openAIToolCall struct {
	ID       string                 `json:"id"`
	Type     string                 `json:"type"`
	Function openAIToolFunctionCall `json:"function"`
}

// openAIToolFunctionCall is the function part of a tool call. Keeping it a named
// type lets the streaming assembler build calls without repeating the struct.
type openAIToolFunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// openAIChoiceMessage and openAIChoice describe one streamed/complete choice.
type openAIChoiceMessage struct {
	Role      string           `json:"role"`
	Content   any              `json:"content"`
	ToolCalls []openAIToolCall `json:"tool_calls"`
}

type openAIChoice struct {
	Message      openAIChoiceMessage `json:"message"`
	FinishReason string              `json:"finish_reason,omitempty"`
}

type openAIChatToolResponse struct {
	Choices []openAIChoice `json:"choices"`
	Model   string         `json:"model"`
}

const maxAIToolResultBytes = 2 * 1024 * 1024

var formulaArithmeticReferencePattern = regexp.MustCompile(`(?i)([A-Z]{1,3})(?:\{\{row\}\}|[0-9]+)\s*([*/+\-])\s*([A-Z]{1,3})(?:\{\{row\}\}|[0-9]+)`)
var formulaKeyArithmeticPattern = regexp.MustCompile(`\{\{([a-zA-Z0-9_]+)\}\}\s*([*/+\-])\s*\{\{([a-zA-Z0-9_]+)\}\}`)

func (s *AIService) buildToolRegistry() map[string]ToolFunc {
	return map[string]ToolFunc{
		"get_user_context":          s.toolGetUserContext,
		"get_my_permissions":        s.toolGetMyPermissions,
		"get_erp_context":            s.toolGetERPContext,
		"get_erp_actionable_summary": s.toolGetERPActionableSummary,
		"search_erp_quote_history":   s.toolSearchERPQuoteHistory,
		"search_erp_customers":       s.toolSearchERPCustomers,
		"search_erp_orders":         s.toolSearchERPOrders,
		"get_erp_order":             s.toolGetERPOrder,
		"search_erp_suppliers":       s.toolSearchERPSuppliers,
		"analyze_sheet_profit":       s.toolAnalyzeSheetProfit,
		"get_boss_profit_report":     s.toolGetBossProfitReport,
		"export_erp_to_sheet":        s.toolExportERPToSheet,
		"get_ordoro_order_status":    s.toolGetOrdoroOrderStatus,
		"preview_erp_action":         s.toolPreviewERPAction,
		"query_sheet":               s.toolQuerySheet,
		"get_open_workbook_context": s.toolGetOpenWorkbookContext,
		"search_sheet_content":      s.toolSearchSheetContent,
		"search_spreadsheets":       s.toolSearchSpreadsheets,
		"search_sheet_rows":         s.toolSearchSheetRows,
		"lookup_sheet_records":      s.toolLookupSheetRecords,
		"calculate_sheet_metrics":   s.toolCalculateSheetMetrics,
		"calculate_expression":      s.toolCalculateExpression,
		"insert_row":                s.toolInsertRow,
		"delete_row":                s.toolDeleteRow,
		"insert_column":             s.toolInsertColumn,
		"generate_report":           s.toolGenerateReport,
		"schedule_daily_report":     s.toolScheduleDailyReport,
		"preview_spreadsheet_plan":  s.toolPreviewSpreadsheetPlan,
		"create_workbook":           s.toolCreateWorkbook,
		"create_sheet":              s.toolCreateSheet,
		"update_workbook":           s.toolUpdateWorkbook,
		"update_sheet_name":         s.toolUpdateSheetName,
		"set_cell_format":           s.toolSetCellFormat,
		"format_cell_range":         s.toolFormatCellRange,
		"configure_approval_flow":   s.toolConfigureApprovalFlow,
		"create_financial_report":   s.toolCreateFinancialReport,
		"list_summary_pages":        s.toolListSummaryPages,
		"create_summary_page":       s.toolCreateSummaryPage,
		"update_summary_page":       s.toolUpdateSummaryPage,
		// Advanced spreadsheet editing: range based tools that replace hundreds
		// of single-cell turns with one validated call.
		"inspect_sheet_range":        s.toolInspectSheetRange,
		"inspect_sheet_cells":        s.toolInspectSheetCells,
		"set_cell_hyperlink":         s.toolSetCellHyperlink,
		"copy_sheet_range":           s.toolCopySheetRange,
		"batch_update_cells":         s.toolBatchUpdateCells,
		"run_sheet_formulas":         s.toolRunSheetFormulas,
		"recalculate_sheet_formulas": s.toolRecalculateSheetFormulas,
		"sort_sheet_range":           s.toolSortSheetRange,
		"filter_sheet_rows":      s.toolFilterSheetRows,
		"aggregate_sheet_rows":   s.toolAggregateSheetRows,
		"dedupe_sheet_rows":      s.toolDedupeSheetRows,
		"run_spreadsheet_script": s.toolRunSpreadsheetScript,
		"list_sheet_versions":    s.toolListSheetVersions,
		"restore_sheet_version":  s.toolRestoreSheetVersion,
	}
}

func (s *AIService) buildAgentConversation(userID int64, assistant *activeAIAssistant, messages []ChatMessage, chatContext *ChatContext) ([]map[string]any, error) {
	conversation := s.buildAgentMessages(userID, assistant, messages)
	if chatContext != nil && chatContext.WorkbookID != nil && *chatContext.WorkbookID > 0 {
		workbook, err := s.getSearchWorkbook(userID, *chatContext.WorkbookID, s.permService.NewAccessScope())
		if err != nil {
			return nil, fmt.Errorf("选中的工作簿不可访问: %w", err)
		}
		sheetIDs := uniquePositiveInt64s(chatContext.SheetIDs, 48)
		if len(sheetIDs) == 0 {
			for _, sheet := range workbook.Sheets {
				sheetIDs = append(sheetIDs, sheet.ID)
			}
		}
		if len(sheetIDs) == 0 {
			return nil, fmt.Errorf("选中的工作簿没有可读取的工作表")
		}
		// Chat startup only needs IDs and columns. The old 200-row preview loaded
		// and permission-checked every row before the model could even search.
		payload, err := marshalAgentWorkbookContext(workbook, sheetIDs)
		if err != nil {
			return nil, err
		}
		workbookSheetIDs := make([]int64, 0, len(workbook.Sheets))
		for _, sheet := range workbook.Sheets {
			workbookSheetIDs = append(workbookSheetIDs, sheet.ID)
		}
		previews := make([]string, 0, agentSheetPreviewSheets)
		for _, sheetID := range previewSheetIDs(chatContext, workbookSheetIDs) {
			preview, _, err := s.buildAgentSheetPreview(userID, sheetID)
			if err != nil || preview == "" {
				continue
			}
			previews = append(previews, preview)
		}
		content := fmt.Sprintf("用户当前打开的工作簿为「%s」，已授权的表结构如下：\n%s", workbook.Name, payload)
		if permSummary := s.buildOpenWorkbookPermissionSummary(userID, workbook, sheetIDs); permSummary != "" {
			content += "\n\n" + permSummary
		}
		if len(previews) > 0 {
			content += "\n\n当前工作表的数据预览（TSV，第一列 row 是 0-based 数据行号，可直接用作写入工具的 row；界面行号 = row+2）。预览标明“全部数据”时无需再读取即可回答或修改：\n\n" + strings.Join(previews, "\n\n")
		} else {
			content += "\n\n以上不含单元格数据：查找内容调用 search_sheet_content（默认先搜此工作簿），不得猜测单元格值。"
		}
		contextMessage := map[string]any{"role": "system", "content": content}
		conversation = append(append([]map[string]any{}, conversation[:1]...), append([]map[string]any{contextMessage}, conversation[1:]...)...)
	}
	if chatContext != nil && (chatContext.FolderID != nil || len(chatContext.WorkbookIDs) > 0) {
		pinned, err := s.buildPinnedWorkbooksContext(userID, chatContext)
		if err != nil {
			return nil, err
		}
		if pinned != "" {
			pinnedMessage := map[string]any{"role": "system", "content": pinned}
			conversation = append(append([]map[string]any{}, conversation[:1]...), append([]map[string]any{pinnedMessage}, conversation[1:]...)...)
		}
	}
	if chatContext != nil && chatContext.Selection != nil && chatContext.Selection.SheetID > 0 {
		selection := chatContext.Selection
		if err := s.ensureSheetViewAccess(userID, selection.SheetID); err != nil {
			return nil, fmt.Errorf("选中的单元格范围不可访问: %w", err)
		}
		rowText := "全部数据行"
		if selection.StartRow != nil && selection.EndRow != nil {
			rowText = fmt.Sprintf("数据行 %d-%d（0-based，界面第 %d-%d 行）", *selection.StartRow, *selection.EndRow, *selection.StartRow+2, *selection.EndRow+2)
		}
		columnText := "未提供"
		if len(selection.ColumnKeys) > 0 {
			columnText = strings.Join(selection.ColumnKeys, ", ")
		}
		rangeDisplay := strings.TrimSpace(selection.RangeLabel)
		if a1 := strings.TrimSpace(selection.A1Range); a1 != "" && !strings.Contains(rangeDisplay, a1) {
			if rangeDisplay != "" {
				rangeDisplay = fmt.Sprintf("%s（%s）", a1, rangeDisplay)
			} else {
				rangeDisplay = a1
			}
		}
		var selectionBuilder strings.Builder
		fmt.Fprintf(
			&selectionBuilder,
			"用户已在工作表 ID %d 中框选范围「%s」：%s，列 key 为 [%s]。当用户说“这里”“选中的”“这些行/列”时，必须严格限定在该精确坐标范围内操作，不得擅自扩大到整张表；批量修改优先一步调用 batch_update_cells、run_sheet_formulas 或 format_cell_range。",
			selection.SheetID, rangeDisplay, rowText, columnText,
		)
		if selectedText := strings.TrimSpace(selection.SelectedText); selectedText != "" {
			if len([]rune(selectedText)) > 800 {
				selectedText = string([]rune(selectedText)[:800]) + "…"
			}
			fmt.Fprintf(&selectionBuilder, "\n用户划词/聚焦文本：%q", selectedText)
		}
		if preview, permNote, previewErr := s.buildSelectionRangePreview(userID, selection); previewErr == nil {
			if permNote != "" {
				selectionBuilder.WriteString("\n选区实时权限：" + permNote)
			}
			if preview != "" {
				selectionBuilder.WriteString("\n\n" + preview)
			}
		}
		selectionMessage := map[string]any{
			"role":    "system",
			"content": selectionBuilder.String(),
		}
		conversation = append(append([]map[string]any{}, conversation[:1]...), append([]map[string]any{selectionMessage}, conversation[1:]...)...)
	}
	if chatContext != nil && len(chatContext.AttachmentIDs) > 0 {
		updated, err := s.addAttachmentContext(userID, assistant, conversation, chatContext.AttachmentIDs)
		if err != nil {
			return nil, err
		}
		conversation = updated
	}
	return conversation, nil
}
func (s *AIService) chatWithTools(userID, assistantID int64, messages []ChatMessage, chatContext *ChatContext) (*ChatResponse, error) {
	assistant, err := s.resolveAIAssistant(assistantID)
	if err != nil {
		return nil, err
	}

	conversation, err := s.buildAgentConversation(userID, assistant, messages, chatContext)
	if err != nil {
		return nil, err
	}
	openContext := openSheetContextFromChatContext(chatContext)
	toolDefs := s.buildToolDefinitions()
	touchedSheets := make(map[int64]struct{})
	changedSheets := make(map[int64]struct{})
	resourcesChanged := false
	lastModel := assistant.Model
	toolTraces := make([]ChatToolTrace, 0)
	var pendingOperations []SpreadsheetOperation
	var pendingERPPlan *ERPPendingPlan

	for round := 0; round < 8; round++ {
		resp, assistantMessage, err := s.callAssistantCompletionWithTools(assistant, conversation, toolDefs)
		if err != nil {
			return nil, err
		}
		lastModel = resp.Model
		conversation = append(conversation, assistantMessage)

		if len(resp.Choices) == 0 {
			break
		}

		toolCalls := resp.Choices[0].Message.ToolCalls
		if len(toolCalls) == 0 {
			reply := strings.TrimSpace(extractAIContent(resp.Choices[0].Message.Content))
			if reply == "" {
				reply = "已完成处理。"
			}
			return &ChatResponse{
				AssistantID:       assistant.ID,
				AssistantName:     assistant.Name,
				Reply:             reply,
				Model:             lastModel,
				TouchedSheetIDs:   sortedTouchedSheetIDs(touchedSheets),
				ChangedSheetIDs:   sortedTouchedSheetIDs(changedSheets),
				ResourcesChanged:  resourcesChanged,
				PendingOperations: pendingOperations,
				PendingERPPlan:    pendingERPPlan,
				ToolTraces:        toolTraces,
			}, nil
		}

		for _, call := range toolCalls {
			if call.Function.Name == "preview_erp_action" && pendingERPPlan != nil {
				message := "本轮对话已经生成一个 ERP 待确认步骤；请先让员工确认、修改或放弃当前步骤，再准备下一步。"
				toolTraces = append(toolTraces, ChatToolTrace{Name: call.Function.Name, Status: "error", Summary: message})
				conversation = append(conversation, map[string]any{
					"role":         "tool",
					"tool_call_id": call.ID,
					"content":      fmt.Sprintf(`{"error":%q}`, message),
				})
				continue
			}
			tool := s.tools[call.Function.Name]
			if tool == nil {
				toolTraces = append(toolTraces, ChatToolTrace{Name: call.Function.Name, Status: "error", Summary: "工具不存在"})
				conversation = append(conversation, map[string]any{
					"role":         "tool",
					"tool_call_id": call.ID,
					"content":      `{"error":"unsupported tool"}`,
				})
				continue
			}

			args := make(map[string]any)
			if strings.TrimSpace(call.Function.Arguments) != "" {
				if err := json.Unmarshal([]byte(call.Function.Arguments), &args); err != nil {
					toolTraces = append(toolTraces, ChatToolTrace{Name: call.Function.Name, Status: "error", Summary: fmt.Sprintf("工具参数解析失败: %v", err)})
					conversation = append(conversation, map[string]any{
						"role":         "tool",
						"tool_call_id": call.ID,
						"content":      fmt.Sprintf(`{"error":%q}`, fmt.Sprintf("invalid tool arguments: %v", err)),
					})
					continue
				}
			}
			args["_assistant_id"] = assistant.ID
			openContext.inject(args)

			result, err := tool(userID, args)
			if err != nil {
				toolTraces = append(toolTraces, ChatToolTrace{Name: call.Function.Name, Status: "error", Summary: err.Error()})
				conversation = append(conversation, map[string]any{
					"role":         "tool",
					"tool_call_id": call.ID,
					"content":      fmt.Sprintf(`{"error":%q}`, err.Error()),
				})
				continue
			}

			for _, sheetID := range result.TouchedSheetIDs {
				touchedSheets[sheetID] = struct{}{}
			}
			for _, sheetID := range result.ChangedSheetIDs {
				changedSheets[sheetID] = struct{}{}
			}
			resourcesChanged = resourcesChanged || result.ResourcesChanged
			if len(result.PendingOperations) > 0 {
				pendingOperations = result.PendingOperations
			}
			if result.PendingERPPlan != nil {
				pendingERPPlan = result.PendingERPPlan
			}
			toolTraces = append(toolTraces, ChatToolTrace{
				Name:            call.Function.Name,
				Status:          "success",
				Summary:         result.Summary,
				Data:            compactAITraceData(result.Data),
				TouchedSheetIDs: result.TouchedSheetIDs,
			})

			encoded, err := json.Marshal(result.Data)
			if err != nil {
				encoded = []byte(`{"ok":true}`)
			}
			if len(encoded) > maxAIToolResultBytes {
				encoded = []byte(fmt.Sprintf(`{"truncated":true,"message":"tool result exceeded %d bytes"}`, maxAIToolResultBytes))
			}
			conversation = append(conversation, map[string]any{
				"role":         "tool",
				"tool_call_id": call.ID,
				"content":      string(encoded),
			})
		}
	}

	return &ChatResponse{
		AssistantID:       assistant.ID,
		AssistantName:     assistant.Name,
		Reply:             "已完成处理。",
		Model:             lastModel,
		TouchedSheetIDs:   sortedTouchedSheetIDs(touchedSheets),
		ChangedSheetIDs:   sortedTouchedSheetIDs(changedSheets),
		ResourcesChanged:  resourcesChanged,
		PendingOperations: pendingOperations,
		PendingERPPlan:    pendingERPPlan,
		ToolTraces:        toolTraces,
	}, nil
}

func (s *AIService) addAttachmentContext(userID int64, assistant *activeAIAssistant, conversation []map[string]any, attachmentIDs []int64) ([]map[string]any, error) {
	attachmentIDs = uniquePositiveInt64s(attachmentIDs, 4)
	fileContexts := make([]string, 0, len(attachmentIDs))
	imageParts := make([]map[string]any, 0, len(attachmentIDs))

	for _, attachmentID := range attachmentIDs {
		allowed := false
		if s.tradeService != nil {
			matched, tradeAllowed, tradeErr := s.tradeService.AuthorizeTradeAttachment(userID, attachmentID)
			if tradeErr != nil {
				return nil, fmt.Errorf("无权读取附件 #%d", attachmentID)
			}
			if matched {
				if !tradeAllowed {
					return nil, fmt.Errorf("无权读取附件 #%d", attachmentID)
				}
				allowed = true
			}
		}
		if !allowed {
			accessAllowed, accessErr := s.uploadService.CanAccessAttachment(userID, attachmentID)
			if accessErr != nil || !accessAllowed {
				return nil, fmt.Errorf("无权读取附件 #%d", attachmentID)
			}
		}
		attachment, reader, err := s.uploadService.OpenStoredFile(attachmentID)
		if err != nil {
			return nil, err
		}

		if strings.HasPrefix(strings.ToLower(attachment.MimeType), "image/") {
			if !assistant.SupportsVision {
				_ = reader.Close()
				return nil, fmt.Errorf("当前 AI 助手未启用图片理解能力")
			}
			data, readErr := io.ReadAll(io.LimitReader(reader, 8*1024*1024+1))
			_ = reader.Close()
			if readErr != nil {
				return nil, fmt.Errorf("读取图片失败: %w", readErr)
			}
			if len(data) > 8*1024*1024 {
				return nil, fmt.Errorf("图片 %s 超过 8MB，无法发送给 AI", attachment.Filename)
			}
			imageParts = append(imageParts, map[string]any{
				"type":      "image_url",
				"image_url": map[string]any{"url": fmt.Sprintf("data:%s;base64,%s", attachment.MimeType, base64.StdEncoding.EncodeToString(data))},
			})
			continue
		}

		if !assistant.SupportsFiles {
			_ = reader.Close()
			return nil, fmt.Errorf("当前 AI 助手未启用文件读取能力")
		}
		content, readErr := readAIAttachmentText(attachment.Filename, attachment.MimeType, reader)
		_ = reader.Close()
		if readErr != nil {
			return nil, readErr
		}
		fileContexts = append(fileContexts, fmt.Sprintf("文件：%s\n%s", attachment.Filename, content))
	}

	if len(fileContexts) > 0 {
		conversation = append(conversation[:1], append([]map[string]any{{
			"role":    "system",
			"content": "用户已明确附加以下文件。仅依据文件中的真实内容回答，并继续遵守当前账号权限。\n\n" + strings.Join(fileContexts, "\n\n---\n\n"),
		}}, conversation[1:]...)...)
	}
	if len(imageParts) > 0 {
		for index := len(conversation) - 1; index >= 0; index-- {
			if conversation[index]["role"] != "user" {
				continue
			}
			textContent, _ := conversation[index]["content"].(string)
			parts := []map[string]any{{"type": "text", "text": textContent}}
			parts = append(parts, imageParts...)
			conversation[index]["content"] = parts
			break
		}
	}
	return conversation, nil
}

func readAIAttachmentText(filename, mimeType string, reader io.Reader) (string, error) {
	lowerName := strings.ToLower(filename)
	lowerMimeType := strings.ToLower(mimeType)
	if IsSupportedExcelImportFilename(lowerName) || strings.Contains(lowerMimeType, "spreadsheetml") || strings.Contains(lowerMimeType, "macroenabled") || strings.Contains(lowerMimeType, "ms-excel") {
		data, err := io.ReadAll(io.LimitReader(reader, (20<<20)+1))
		if err != nil {
			return "", fmt.Errorf("读取 Excel 文件失败: %w", err)
		}
		if len(data) > 20<<20 {
			return "", fmt.Errorf("Excel 文件不能超过 20MB")
		}
		openName := filename
		if !IsSupportedExcelImportFilename(lowerName) {
			if strings.Contains(lowerMimeType, "ms-excel") && !strings.Contains(lowerMimeType, "macroenabled") {
				openName = filename + ".xls"
			} else {
				openName = filename + ".xlsx"
			}
		}
		workbook, err := openExcelImportFile(data, openName)
		if err != nil {
			return "", fmt.Errorf("读取 Excel 文件失败: %w", err)
		}
		defer workbook.Close()
		sections := make([]string, 0)
		for _, sheetName := range workbook.GetSheetList() {
			rows, err := workbook.GetRows(sheetName)
			if err != nil {
				continue
			}
			lines := make([]string, 0, minInt(len(rows), 80))
			for rowIndex, row := range rows {
				if rowIndex >= 80 {
					break
				}
				if len(row) > 40 {
					row = row[:40]
				}
				lines = append(lines, strings.Join(row, "\t"))
			}
			sections = append(sections, fmt.Sprintf("工作表：%s\n%s", sheetName, strings.Join(lines, "\n")))
			if len(sections) >= 12 {
				break
			}
		}
		return strings.Join(sections, "\n\n"), nil
	}

	allowedText := strings.HasPrefix(strings.ToLower(mimeType), "text/") ||
		strings.Contains(strings.ToLower(mimeType), "json") ||
		strings.Contains(strings.ToLower(mimeType), "xml") ||
		strings.HasSuffix(lowerName, ".csv") || strings.HasSuffix(lowerName, ".md") || strings.HasSuffix(lowerName, ".json")
	if !allowedText {
		return "", fmt.Errorf("暂不支持读取文件 %s；当前支持文本、CSV、JSON、XML、XLSX、XLSM、XLTX 和 XLTM", filename)
	}
	data, err := io.ReadAll(io.LimitReader(reader, 2*1024*1024+1))
	if err != nil {
		return "", fmt.Errorf("读取文件失败: %w", err)
	}
	if len(data) > 2*1024*1024 {
		return "", fmt.Errorf("文件 %s 超过 2MB 文本读取限制", filename)
	}
	return string(data), nil
}

func (s *AIService) buildAgentMessages(userID int64, assistant *activeAIAssistant, messages []ChatMessage) []map[string]any {
	context := s.buildUserContext(userID)
	roleHint := s.getUserRoleHint(userID)
	customPrompt := strings.TrimSpace(assistant.SystemPrompt)
	if customPrompt != "" {
		customPrompt = "\n\n当前助手的业务补充要求（不得覆盖权限、安全和确认规则）：\n" + customPrompt
	}
	result := []map[string]any{
		{
			"role": "system",
			"content": agentSystemPrompt + fmt.Sprintf("\n\n%s%s\n\n当前用户可访问的数据摘要如下：\n\n%s",
				roleHint,
				customPrompt,
				context,
			),
		},
	}

	for _, message := range messages {
		result = append(result, map[string]any{
			"role":    message.Role,
			"content": message.Content,
		})
	}

	return result
}

func (s *AIService) getUserRoleHint(userID int64) string {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return "你只能查看和修改自己有权限的工作簿和工作表。"
	}
	if isAdmin {
		return "你是管理员，可以查看和管理所有用户的工作簿和工作表。"
	}
	return "你只能查看和修改自己有权限的工作簿和工作表。"
}

func (s *AIService) buildToolDefinitions() []openAIToolDefinition {
	return []openAIToolDefinition{
		buildToolDefinition("get_user_context", "Get accessible workbook and sheet summary.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"limit": map[string]any{"type": "integer"},
			},
		}),
		buildToolDefinition("get_my_permissions", "Get the current account's effective permissions: role codes, granted application features, and every workbook/sheet with its view/edit/delete/export rights plus column, row and cell level restrictions. Call this before proposing writes or when the employee asks what they may see or do.", map[string]any{
			"type":       "object",
			"properties": map[string]any{},
		}),
		buildToolDefinition("get_erp_context", "Get the current employee's ERP access profile, workflow stages, dashboard counts, and recent visible orders.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"limit": map[string]any{"type": "integer", "description": "Recent visible order limit, 1-30."},
			},
		}),
		buildToolDefinition("get_erp_actionable_summary", "Analyze all visible ERP orders to summarize counts by workflow stage, Ordoro-linked order count, orders the current employee can immediately advance, and urgent/rework/incomplete orders needing priority attention.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"limit": map[string]any{"type": "integer", "description": "Max orders returned in actionable/attention lists, 1-30."},
			},
		}),
		buildToolDefinition("search_erp_quote_history", "Search historical product quotes (both supplier quotes and customer quotes) by SKU, product name, or specification so the employee can compare past prices, margins, and suppliers.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"query":       map[string]any{"type": "string", "description": "SKU, product name, or specification keyword."},
				"customer_id": map[string]any{"type": "integer", "description": "Optional customer ID to narrow historical quotes."},
				"limit":       map[string]any{"type": "integer", "description": "Max quote history entries, 1-60."},
			},
		}),
		buildToolDefinition("search_erp_customers", "Search customers visible to the current employee by name, company, code, phone, email, or WhatsApp identity.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"query": map[string]any{"type": "string"},
				"limit": map[string]any{"type": "integer"},
			},
		}),
		buildToolDefinition("search_erp_orders", "Search visible ERP orders by order number, inquiry title, customer, destination, SKU, product name, or specification. Returns permission-redacted order and item data.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"query":       map[string]any{"type": "string"},
				"stage":       map[string]any{"type": "string"},
				"customer_id": map[string]any{"type": "integer"},
				"limit":       map[string]any{"type": "integer"},
			},
		}),
		buildToolDefinition("get_erp_order", "Read one visible ERP order with its permission-redacted items, quotes, current stage, blockers, and next-step capabilities.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"order_id":    map[string]any{"type": "integer"},
				"order_query": map[string]any{"type": "string", "description": "Order number, inquiry title, customer, SKU, or product keyword when order_id is unknown."},
			},
		}),
		buildToolDefinition("search_erp_suppliers", "Search suppliers visible to the current employee by code, name, company, contact, phone, or email.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"query": map[string]any{"type": "string"},
				"limit": map[string]any{"type": "integer"},
			},
		}),
		buildToolDefinition("analyze_sheet_profit", "Parse an open or specified sales/order spreadsheet (respecting employee permissions) to perform full profit accounting by order, salesperson, and SKU/model, and check which completed orders are new vs already imported in ERP (deduplicated by customer + deal date + model/amount/tracking).", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":          map[string]any{"type": "integer", "description": "Spreadsheet ID to analyze (auto-filled when a sheet is open)."},
				"start_row":         map[string]any{"type": "integer", "description": "Optional 0-based start row (e.g. from selection)."},
				"end_row":           map[string]any{"type": "integer", "description": "Optional 0-based end row (e.g. from selection)."},
				"currency":          map[string]any{"type": "string", "description": "Default currency if not specified per row, e.g. USD or CNY."},
				"exchange_rate_cny": map[string]any{"type": "number", "description": "Optional exchange rate to CNY (e.g. 7.2) overriding sheet rate."},
				"settlement_month":  map[string]any{"type": "string", "description": "Optional YYYY-MM settlement month."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("get_boss_profit_report", "Read the ERP Boss Panel monthly or yearly profit report (requires boss/manager permission), returning every salesperson's profit summary, SKU/product profitability, and per-order model details.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"period":     map[string]any{"type": "string", "enum": []string{"month", "year"}, "description": "Report period: month (default) or year."},
				"year":       map[string]any{"type": "integer", "description": "4-digit year, defaults to current year."},
				"month":      map[string]any{"type": "integer", "description": "Month 1-12 when period=month."},
				"owner_name": map[string]any{"type": "string", "description": "Optional salesperson name filter."},
			},
		}),
		buildToolDefinition("export_erp_to_sheet", "Sync live ERP data directly into a styled online YaERP spreadsheet workbook/sheet with live SUM/margin formulas (closing the ERP -> Spreadsheet loop). Supports kind='boss_profit' (salesperson profit + SKU detail tabs), kind='orders' (filtered order register), or kind='order_packing' (photo-style packing slip sheet for one order).", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"kind":             map[string]any{"type": "string", "enum": []string{"boss_profit", "orders", "order_packing"}},
				"title":            map[string]any{"type": "string", "description": "Optional workbook title."},
				"workbook_id":      map[string]any{"type": "integer", "description": "Optional existing workbook ID to append the new sheet into."},
				"period":           map[string]any{"type": "string", "enum": []string{"month", "year"}},
				"year":             map[string]any{"type": "integer"},
				"month":            map[string]any{"type": "integer"},
				"order_id":         map[string]any{"type": "integer", "description": "Required when kind='order_packing'."},
				"settlement_month": map[string]any{"type": "string", "description": "Optional YYYY-MM filter when kind='orders'."},
				"stage":            map[string]any{"type": "string", "description": "Optional stage filter when kind='orders'."},
				"search":           map[string]any{"type": "string", "description": "Optional keyword filter when kind='orders'."},
			},
			"required": []string{"kind"},
		}),
		buildToolDefinition("get_ordoro_order_status", "Inspect an ERP order's Ordoro binding, live carrier/tracking status, shipping label availability, matched SKU lines, and return clickable links to the Ordoro label center and custom packing slip designer.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"order_id": map[string]any{"type": "integer", "description": "ERP order ID."},
			},
			"required": []string{"order_id"},
		}),
		buildToolDefinition("preview_erp_action", "Prepare exactly one permission-checked ERP mutation for employee confirmation. This tool never writes ERP data. Supported kinds: create_customer, update_customer, create_supplier, create_inquiry, add_inquiry_items, record_supplier_quotes, create_customer_quote, update_stage_data, advance_order, import_completed_orders (batch import completed historical orders from a spreadsheet with automatic customer/date/model deduplication and AI-import badge).", erpActionToolSchema()),
		buildToolDefinition("query_sheet", "Read a page of visible sheet rows and an optional full-sheet profile. Check has_more and next_start_row before concluding that the sheet has been fully read.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":        map[string]any{"type": "integer"},
				"start_row":       map[string]any{"type": "integer", "description": "0-based data row to start from. Use next_start_row from the previous response for pagination."},
				"limit":           map[string]any{"type": "integer", "description": "Rows per page. Default 100, maximum 200. Do not use 1 unless the user explicitly asks for one row."},
				"column_keys":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"include_profile": map[string]any{"type": "boolean", "description": "Include a compact profile calculated from all visible rows. Defaults to true on the first page."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("get_open_workbook_context", "Identify the workbook and sheet the employee currently has open in the spreadsheet UI, including the active sheet, its columns, and the selected range. Call this first whenever the request says 这个表/当前表格/我正在看的/这里 and you do not already know the exact id.", map[string]any{
			"type":       "object",
			"properties": map[string]any{},
		}),
		buildToolDefinition("search_sheet_content", "Keyword search across spreadsheet cell values, tuned so the visible table is searched first. It searches the workbook the employee currently has open FIRST and stops as soon as the limit is reached; only scope=all fans out to the remaining accessible workbooks (most recently updated first, capped by max_sheets). Prefer this over search_spreadsheets when looking for data, and over query_sheet when you do not know which sheet holds the value. scope defaults to current when a workbook is open, otherwise all.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"keywords":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Search terms matched as case-insensitive substrings."},
				"query":          map[string]any{"type": "string", "description": "Shortcut for a single keyword or a comma separated list."},
				"scope":          map[string]any{"type": "string", "description": "current (open workbook only, default when known), workbook (workbook_id only), or all (open workbook first, then other workbooks lazily)."},
				"workbook_id":    map[string]any{"type": "integer", "description": "Optional. Defaults to the workbook the employee currently has open."},
				"workbook_name":  map[string]any{"type": "string", "description": "Optional workbook name hint; filters metadata before reading cell data."},
				"sheet_name":     map[string]any{"type": "string", "description": "Optional sheet name hint; narrows search without loading other sheets."},
				"sheet_id":       map[string]any{"type": "integer", "description": "Exact sheet ID. Bypasses account-wide workbook listing."},
				"start_row":      map[string]any{"type": "integer", "description": "0-based data-row cursor, defaults to 0. Use next_start_row to continue."},
				"sheet_ids":      map[string]any{"type": "array", "items": map[string]any{"type": "integer"}, "description": "Optional. Restrict the search to these sheets."},
				"column_keys":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional. Only match inside these column keys."},
				"mode":           map[string]any{"type": "string", "description": "any (default) or all."},
				"limit":          map[string]any{"type": "integer", "description": "Maximum matches, default 20, maximum 100."},
				"max_sheets":     map[string]any{"type": "integer", "description": "Maximum sheets scanned when scope=all, default 40, maximum 120."},
				"return_columns": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional. Only return these columns of each matching row."},
			},
		}),
		buildToolDefinition("search_spreadsheets", "Search all accessible spreadsheets by name (workbook or sheet name). This does not search cell values; use search_sheet_content to find data.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"keywords": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"mode":     map[string]any{"type": "string", "description": "any or all"},
				"limit":    map[string]any{"type": "integer"},
			},
			"required": []string{"keywords"},
		}),
		buildToolDefinition("search_sheet_rows", "Search rows in one sheet by keywords.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":       map[string]any{"type": "integer"},
				"keywords":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"mode":           map[string]any{"type": "string", "description": "any or all"},
				"limit":          map[string]any{"type": "integer"},
				"start_row":      map[string]any{"type": "integer"},
				"return_columns": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			},
			"required": []string{"sheet_id", "keywords"},
		}),
		buildToolDefinition("lookup_sheet_records", "Lookup rows in one sheet by field criteria.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":       map[string]any{"type": "integer"},
				"criteria":       map[string]any{"type": "object"},
				"match_mode":     map[string]any{"type": "string", "description": "contains or exact"},
				"limit":          map[string]any{"type": "integer"},
				"return_columns": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			},
			"required": []string{"sheet_id", "criteria"},
		}),
		buildToolDefinition("calculate_sheet_metrics", "Calculate metrics for numeric columns in a sheet.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":    map[string]any{"type": "integer"},
				"column_keys": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"metrics":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"keywords":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"mode":        map[string]any{"type": "string", "description": "any or all"},
			},
			"required": []string{"sheet_id", "column_keys", "metrics"},
		}),
		buildToolDefinition("calculate_expression", "Evaluate a basic math expression.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"expression": map[string]any{"type": "string"},
				"scale":      map[string]any{"type": "integer"},
			},
			"required": []string{"expression"},
		}),
		buildToolDefinition("insert_row", "Insert one data row. The new row gets index `row` and rows below move down (formulas follow). Use row = current row count to append.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"row":        map[string]any{"type": "integer", "description": "0-based data row the new row will occupy."},
				"row_values": map[string]any{"type": "object", "description": "Map of column key to value for the new row."},
			},
			"required": []string{"sheet_id", "row"},
		}),
		buildToolDefinition("delete_row", "Delete one data row; rows below move up (formulas follow).", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"row":      map[string]any{"type": "integer"},
			},
			"required": []string{"sheet_id", "row"},
		}),
		buildToolDefinition("insert_column", "Insert a new column.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":                map[string]any{"type": "integer"},
				"column_key":              map[string]any{"type": "string"},
				"column_name":             map[string]any{"type": "string"},
				"column_type":             map[string]any{"type": "string"},
				"insert_after_column_key": map[string]any{"type": "string"},
				"value":                   map[string]any{},
				"formula_template":        map[string]any{"type": "string"},
			},
			"required": []string{"sheet_id", "column_key", "column_name"},
		}),
		buildToolDefinition("generate_report", "Generate an Excel report for a sheet.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"filename": map[string]any{"type": "string"},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("schedule_daily_report", "Create a daily report schedule.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":          map[string]any{"type": "integer"},
				"time":              map[string]any{"type": "string"},
				"timezone":          map[string]any{"type": "string"},
				"filename_template": map[string]any{"type": "string"},
			},
			"required": []string{"sheet_id", "time"},
		}),
		buildToolDefinition("preview_spreadsheet_plan", "Propose spreadsheet changes for the employee to confirm in the UI instead of writing them. Pass the exact operations; nothing is written until the employee confirms. Use only for risky edits (deleting several rows, overwriting many filled cells, unclear targets).", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"operations": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"kind":                    map[string]any{"type": "string", "enum": []string{"update_cell", "insert_row", "delete_row", "insert_column", "fill_formula"}},
							"sheet_id":                map[string]any{"type": "integer"},
							"row":                     map[string]any{"type": "integer", "description": "0-based data row"},
							"column_key":              map[string]any{"type": "string"},
							"column_name":             map[string]any{"type": "string"},
							"value":                   map[string]any{},
							"row_values":              map[string]any{"type": "object"},
							"column_type":             map[string]any{"type": "string"},
							"insert_after_column_key": map[string]any{"type": "string"},
							"start_row":               map[string]any{"type": "integer"},
							"end_row":                 map[string]any{"type": "integer"},
							"formula_template":        map[string]any{"type": "string"},
							"reason":                  map[string]any{"type": "string", "description": "Short Chinese reason shown to the employee."},
						},
						"required": []string{"kind", "sheet_id"},
					},
				},
			},
			"required": []string{"operations"},
		}),
		buildToolDefinition("create_workbook", "Create a workbook.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"name":        map[string]any{"type": "string"},
				"description": map[string]any{"type": "string"},
			},
			"required": []string{"name"},
		}),
		buildToolDefinition("create_sheet", "Create a sheet in a workbook. Each column requires a unique key and display name. Use type=select with options for dropdown fields.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workbook_id": map[string]any{"type": "integer"},
				"name":        map[string]any{"type": "string"},
				"columns": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"key":           map[string]any{"type": "string"},
							"name":          map[string]any{"type": "string"},
							"type":          map[string]any{"type": "string", "enum": []string{"text", "number", "currency", "date", "select", "checkbox", "image", "formula", "percentage"}},
							"width":         map[string]any{"type": "number"},
							"required":      map[string]any{"type": "boolean"},
							"options":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
							"option_colors": map[string]any{"type": "object"},
							"searchable":    map[string]any{"type": "boolean"},
							"currencyCode":  map[string]any{"type": "string"},
						},
						"required": []string{"key", "name", "type"},
					},
				},
			},
			"required": []string{"workbook_id", "name"},
		}),
		buildToolDefinition("update_workbook", "Update workbook name or description.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"workbook_id": map[string]any{"type": "integer"},
				"name":        map[string]any{"type": "string"},
				"description": map[string]any{"type": "string"},
			},
			"required": []string{"workbook_id"},
		}),
		buildToolDefinition("update_sheet_name", "Rename a sheet.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"name":     map[string]any{"type": "string"},
			},
			"required": []string{"sheet_id", "name"},
		}),
		buildToolDefinition("set_cell_format", "Set one column type and optional dropdown, checkbox, currency, and option color metadata. For dropdowns use format=select and put choices in options.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":      map[string]any{"type": "integer"},
				"column_key":    map[string]any{"type": "string"},
				"format":        map[string]any{"type": "string", "enum": []string{"text", "number", "currency", "date", "percentage", "formula", "select", "checkbox", "image"}},
				"options":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"option_colors": map[string]any{"type": "object", "description": "Map option text to {background_color,text_color}."},
				"searchable":    map[string]any{"type": "boolean", "description": "Open a searchable picker when a select cell is clicked."},
				"currencyCode":  map[string]any{"type": "string"},
			},
			"required": []string{"sheet_id", "column_key", "format"},
		}),
		buildToolDefinition("configure_approval_flow", "Create a hold-until-approved workflow for exact sheet rows and columns. Omit start_row/end_row for all data rows. Pending values are committed only after final approval.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":    map[string]any{"type": "integer"},
				"name":        map[string]any{"type": "string"},
				"description": map[string]any{"type": "string"},
				"start_row":   map[string]any{"type": "integer", "description": "0-based first data row; omit with end_row for all rows"},
				"end_row":     map[string]any{"type": "integer", "description": "0-based last data row; omit with start_row for all rows"},
				"column_keys": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"approval_steps": map[string]any{"type": "array", "items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"name":               map[string]any{"type": "string"},
						"user_ids":           map[string]any{"type": "array", "items": map[string]any{"type": "integer"}},
						"department_ids":     map[string]any{"type": "array", "items": map[string]any{"type": "integer"}},
						"required_approvals": map[string]any{"type": "integer"},
					},
					"required": []string{"name", "required_approvals"},
				}},
				"notify_submitter": map[string]any{"type": "boolean"},
			},
			"required": []string{"sheet_id", "name", "column_keys", "approval_steps"},
		}),
		buildToolDefinition("format_cell_range", "Design spreadsheet cell presentation and number formats. Rows are 0-based data rows; the header is controlled by scope=header/all. Use this for number_format (currency, percentage, thousands, date, text '@', etc.), colors, typography, alignment, wrapping, borders, row height and column width.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":             map[string]any{"type": "integer"},
				"scope":                map[string]any{"type": "string", "enum": []string{"header", "data", "all"}},
				"start_row":            map[string]any{"type": "integer", "description": "0-based first data row"},
				"end_row":              map[string]any{"type": "integer", "description": "0-based last data row"},
				"column_keys":          map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"number_format":        map[string]any{"type": "string", "description": "Number format pattern or alias, e.g. '¥#,##0.00', '$#,##0.00', '#,##0.00', '0.00%', 'yyyy-MM-dd', '@', 'General', or alias cny/usd/percent/thousands/date/text/integer/decimal."},
				"background_color":     map[string]any{"type": "string", "description": "Hex color such as #E0F2FE"},
				"text_color":           map[string]any{"type": "string", "description": "Hex color such as #0F172A"},
				"bold":                 map[string]any{"type": "boolean"},
				"italic":               map[string]any{"type": "boolean"},
				"underline":            map[string]any{"type": "boolean"},
				"strikethrough":        map[string]any{"type": "boolean"},
				"font_family":          map[string]any{"type": "string"},
				"font_size":            map[string]any{"type": "number"},
				"horizontal_alignment": map[string]any{"type": "string", "enum": []string{"left", "center", "right"}},
				"vertical_alignment":   map[string]any{"type": "string", "enum": []string{"top", "middle", "bottom"}},
				"wrap":                 map[string]any{"type": "boolean"},
				"border_color":         map[string]any{"type": "string"},
				"border_style":         map[string]any{"type": "string", "enum": []string{"thin", "dotted", "dashed", "double", "thick"}},
				"column_width":         map[string]any{"type": "number"},
				"row_height":           map[string]any{"type": "number"},
				"clear_format":         map[string]any{"type": "boolean"},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("create_financial_report", "Create a new financial analysis workbook from accessible source sheets. Source sheets are read only; the report is created as a new workbook owned by the current user.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"name":             map[string]any{"type": "string"},
				"source_sheet_ids": map[string]any{"type": "array", "items": map[string]any{"type": "integer"}},
			},
			"required": []string{"source_sheet_ids"},
		}),
		buildToolDefinition("list_summary_pages", "List AI web summary pages accessible to the current user.", map[string]any{
			"type":       "object",
			"properties": map[string]any{},
		}),
		buildToolDefinition("create_summary_page", "Create an AI web summary page from one or more accessible workbooks.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"title":        map[string]any{"type": "string"},
				"workbook_ids": map[string]any{"type": "array", "items": map[string]any{"type": "integer"}},
				"prompt":       map[string]any{"type": "string"},
			},
			"required": []string{"title", "workbook_ids"},
		}),
		buildToolDefinition("update_summary_page", "Edit an existing AI web summary page owned by the current user.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"summary_id": map[string]any{"type": "integer"},
				"title":      map[string]any{"type": "string"},
				"headline":   map[string]any{"type": "string"},
				"overview":   map[string]any{"type": "string"},
				"metrics":    map[string]any{"type": "array", "items": map[string]any{"type": "object"}},
				"sections":   map[string]any{"type": "array", "items": map[string]any{"type": "object"}},
			},
			"required": []string{"summary_id"},
		}),
		buildToolDefinition("inspect_sheet_range", "Describe the structure of a sheet before planning edits: every column with key/name/type/options, the visible row count, distinct value counts and sample values. Use this instead of paging through query_sheet when you need to understand or reference columns.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":      map[string]any{"type": "integer"},
				"sample_values": map[string]any{"type": "integer", "description": "Distinct sample values per column, 1-20. Default 5."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("inspect_sheet_cells", "Inspect exact cell values, formulas, clickable hyperlinks (url/text/tooltip), and resolved cell formatting (number_format, colors, bold/italic/underline, alignment, borders) for a range. Read only and strictly permission-filtered.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":      map[string]any{"type": "integer"},
				"start_row":     map[string]any{"type": "integer", "description": "0-based first data row, default 0."},
				"end_row":       map[string]any{"type": "integer", "description": "0-based last data row, inclusive."},
				"column_keys":   map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional column keys, names, or letters (e.g. ['A','B'])."},
				"include_empty": map[string]any{"type": "boolean", "description": "Whether to include completely empty unformatted cells."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("set_cell_hyperlink", "Add, update, or remove native clickable hyperlinks on one or more cells without losing existing cell formatting. Pass either a single (row, column_key, url, text) or batch links:[{row, column_key, url, text, tooltip, remove}].", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"row":        map[string]any{"type": "integer", "description": "0-based data row for single-cell edit."},
				"column_key": map[string]any{"type": "string", "description": "Column key, exact name, or Excel letter."},
				"url":        map[string]any{"type": "string", "description": "Target hyperlink URL (https://..., mailto:..., etc.)."},
				"text":       map[string]any{"type": "string", "description": "Optional visible link text; defaults to existing cell text or URL."},
				"tooltip":    map[string]any{"type": "string", "description": "Optional hover tooltip."},
				"remove":     map[string]any{"type": "boolean", "description": "Set true to strip the hyperlink while keeping plain text."},
				"links": map[string]any{
					"type":        "array",
					"description": "Batch mode: up to 500 hyperlink edits in one call.",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"row":        map[string]any{"type": "integer"},
							"column_key": map[string]any{"type": "string"},
							"url":        map[string]any{"type": "string"},
							"text":       map[string]any{"type": "string"},
							"tooltip":    map[string]any{"type": "string"},
							"remove":     map[string]any{"type": "boolean"},
						},
						"required": []string{"row", "column_key"},
					},
				},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("copy_sheet_range", "Copy a rectangular range of cells (within the same sheet or to another authorized sheet) while preserving numeric values (never prefixing '='), number formats, colors/styles, clickable hyperlinks, and relative-shifted formulas.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":           map[string]any{"type": "integer", "description": "Source sheet ID."},
				"target_sheet_id":    map[string]any{"type": "integer", "description": "Optional destination sheet ID; defaults to sheet_id."},
				"source_start_row":   map[string]any{"type": "integer", "description": "0-based first source data row."},
				"source_end_row":     map[string]any{"type": "integer", "description": "0-based last source data row, inclusive."},
				"source_column_keys": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional source column keys/names/letters; omit for all columns."},
				"target_start_row":   map[string]any{"type": "integer", "description": "0-based destination start data row."},
				"target_column_keys": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Optional destination column keys/names/letters (same count as source, or single starting column)."},
				"copy_values":        map[string]any{"type": "boolean", "description": "Default true."},
				"copy_formats":       map[string]any{"type": "boolean", "description": "Copy cell styles and number formats. Default true."},
				"copy_hyperlinks":    map[string]any{"type": "boolean", "description": "Copy native hyperlinks. Default true."},
				"copy_formulas":      map[string]any{"type": "boolean", "description": "Copy and shift relative formulas; set false to paste cached values only. Default true."},
			},
			"required": []string{"sheet_id", "source_start_row", "target_start_row"},
		}),
		buildToolDefinition("batch_update_cells", "Write many cells in one call. This is the preferred way to edit a range: use it instead of calling update_cell repeatedly. Accepts either rows:[{row, values:{column_key: value}}] or updates:[{row, column_key, value, hyperlink, tooltip, number_format}]. Rows are 0-based data rows (first data row = 0). Never prefix plain numbers with '='; use number_format or format_cell_range for currency/percent/thousands/date/text formatting.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"rows": map[string]any{
					"type":        "array",
					"description": "Row oriented form: one entry per data row.",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"row":    map[string]any{"type": "integer"},
							"values": map[string]any{"type": "object", "description": "Map of column key (or exact column name) to new value (or {text, url} for hyperlink)."},
						},
						"required": []string{"row", "values"},
					},
				},
				"updates": map[string]any{
					"type":        "array",
					"description": "Cell oriented form: one entry per single cell.",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"row":           map[string]any{"type": "integer"},
							"column_key":    map[string]any{"type": "string"},
							"value":         map[string]any{},
							"hyperlink":     map[string]any{"type": "string", "description": "Optional clickable URL to attach to this cell."},
							"tooltip":       map[string]any{"type": "string", "description": "Optional hyperlink tooltip."},
							"number_format": map[string]any{"type": "string", "description": "Optional number format pattern or alias (e.g. '¥#,##0.00', '0.00%', '@')."},
						},
						"required": []string{"row", "column_key", "value"},
					},
				},
				"disable_formula": map[string]any{"type": "boolean", "description": "Never set this on the first request. Writing a plain value into a type=formula column breaks its calculation, so first tell the employee the column is calculated and ask whether to replace the formula with a fixed value. Set true only after the employee has confirmed that in a later message."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("run_sheet_formulas", "Write one formula into every row of a column over a range in a single call, then automatically calculate cached values and report formula errors. Use {{row}} as the placeholder for the Excel row number and {{column_key}} to reference another column of the same row, for example ={{quantity}}*{{unit_price}}. This is the spreadsheet programming entry point: do not write 100 update_cell calls to fill 100 rows.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"column_key": map[string]any{"type": "string", "description": "Target column that receives the formula."},
				"formula":    map[string]any{"type": "string", "description": "Excel compatible formula, e.g. ={{quantity}}*{{unit_price}} or =IF({{status}}=\"已付款\",1,0)."},
				"start_row":  map[string]any{"type": "integer", "description": "0-based first data row. Defaults to the first row."},
				"end_row":    map[string]any{"type": "integer", "description": "0-based last data row, inclusive. Defaults to the last row."},
			},
			"required": []string{"sheet_id", "column_key", "formula"},
		}),
		buildToolDefinition("recalculate_sheet_formulas", "Recalculate all formulas (or a specific column/row range) on the server, refresh cached snapshot values `v` for exports and queries, and return any formula errors (#DIV/0!, #REF!, #VALUE!, #NAME?).", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"column_key": map[string]any{"type": "string", "description": "Optional target formula column key."},
				"start_row":  map[string]any{"type": "integer", "description": "Optional 0-based first data row."},
				"end_row":    map[string]any{"type": "integer", "description": "Optional 0-based last data row."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("sort_sheet_range", "Sort a contiguous block by one column. Numbers sort numerically, text case-insensitively. Translates row-local formulas (e.g. =A2*B2) and $-locked formulas automatically, and refuses sparse ranges, hidden/unwritable cells, cross-row relative formulas, and rows with approval records. At most 2000 changed cells per call; split larger ranges.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"column_key": map[string]any{"type": "string"},
				"descending": map[string]any{"type": "boolean", "description": "true for descending order. Default ascending."},
				"start_row":  map[string]any{"type": "integer"},
				"end_row":    map[string]any{"type": "integer"},
			},
			"required": []string{"sheet_id", "column_key"},
		}),
		buildToolDefinition("filter_sheet_rows", "Return only the data rows matching all given conditions, so you can work on a subset instead of paging the whole sheet. Read only.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"conditions": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"column_key": map[string]any{"type": "string"},
							"op":         map[string]any{"type": "string", "description": "equals, not_equals, contains, not_contains, starts_with, gt, gte, lt, lte, empty, not_empty, in. Default contains-style equals."},
							"value":      map[string]any{},
						},
						"required": []string{"column_key"},
					},
				},
				"limit": map[string]any{"type": "integer", "description": "Maximum rows to return, 1-500. Default 100."},
			},
			"required": []string{"sheet_id", "conditions"},
		}),
		buildToolDefinition("aggregate_sheet_rows", "Group the visible rows of one sheet by up to 3 columns and compute sum/avg/min/max/count per group over ALL rows, e.g. profit by product, amount by supplier or by month. The server does the arithmetic exactly: use it instead of adding numbers yourself or paging through rows. Omit group_by for whole-sheet totals. Read only.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"group_by": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Column keys (or exact names) to group by, at most 3."},
				"metrics": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"column_key": map[string]any{"type": "string"},
							"op":         map[string]any{"type": "string", "enum": []string{"sum", "avg", "min", "max", "count", "count_non_empty"}},
						},
						"required": []string{"op"},
					},
					"description": "Results are keyed like sum(profit); count without column_key counts rows.",
				},
				"conditions": map[string]any{"type": "array", "items": map[string]any{"type": "object"}, "description": "Optional row filter, same format as filter_sheet_rows conditions."},
				"sort_by":    map[string]any{"type": "string", "description": "Metric label such as sum(profit), or rows. Defaults to the first metric."},
				"descending": map[string]any{"type": "boolean", "description": "Default true."},
				"limit":      map[string]any{"type": "integer", "description": "Groups to return, default 50, max 500."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("dedupe_sheet_rows", "Group rows by one or more key columns and report duplicate groups. With apply=true it clears the merge_column on the duplicate rows so only the first occurrence stays authoritative; with apply=false it only reports, which is the safe default.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":     map[string]any{"type": "integer"},
				"key_columns":  map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Columns that together identify a row, e.g. [\"customer\", \"sku\"]."},
				"merge_column": map[string]any{"type": "string", "description": "Column that records the merge result. Required when apply=true."},
				"apply":        map[string]any{"type": "boolean", "description": "false (default) only reports duplicates; true also writes the merge column."},
			},
			"required": []string{"sheet_id", "key_columns"},
		}),
		buildToolDefinition("run_spreadsheet_script", "Run a short, fully validated spreadsheet program over one sheet. This is the most efficient way to express multi-step editing. One statement per line:\n  select where status = \"已付款\"\n  filter where amount > 1000 and region contains \"华南\"\n  sort by amount desc\n  compute total = SUM({{amount}})\n  set note = \"已核对\"\nSupported verbs: select/filter (narrow rows), sort (changes selection order ONLY, never reorders the sheet; call sort_sheet_range for persistent sorting), compute (returns SUM/AVG/COUNT/COUNT_NON_EMPTY/MIN/MAX in the report ONLY, does not write the result cell), set (assigns a literal to every matched row). Statements run top to bottom; all column references and cell permissions are checked before writing.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"script":   map[string]any{"type": "string", "description": "Newline separated statements. Lines starting with # or // are comments."},
			},
			"required": []string{"sheet_id", "script"},
		}),
		buildToolDefinition("list_sheet_versions", "List the recent version history of a sheet so you can see what changed and when. Read only. Each item returns version_id, version_number, source, summary, created_at and can_restore. Use it before proposing a restore.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id": map[string]any{"type": "integer"},
				"page":     map[string]any{"type": "integer", "description": "1-based page. Default 1."},
				"size":     map[string]any{"type": "integer", "description": "Versions per page, 1-200. Default 20."},
			},
			"required": []string{"sheet_id"},
		}),
		buildToolDefinition("restore_sheet_version", "Restore a sheet to a historical version (recover deleted or overwritten data). The current state is automatically snapshotted before restoring, so the restore itself is reversible. Requires confirm=true and a preceding user confirmation. Use list_sheet_versions first to pick version_id.", map[string]any{
			"type": "object",
			"properties": map[string]any{
				"sheet_id":   map[string]any{"type": "integer"},
				"version_id": map[string]any{"type": "integer", "description": "Target version_id from list_sheet_versions."},
				"confirm":    map[string]any{"type": "boolean", "description": "Must be true. Set only after the user explicitly confirms the restore."},
				"reason":     map[string]any{"type": "string", "description": "Short Chinese reason recorded in the audit log."},
			},
			"required": []string{"sheet_id", "version_id", "confirm"},
		}),
	}
}

func (s *AIService) callChatCompletionWithTools(endpoint, apiKey, model string, messages []map[string]any, tools []openAIToolDefinition) (*openAIChatToolResponse, map[string]any, error) {
	requestBody := map[string]any{
		"model":    model,
		"messages": messages,
	}
	if len(tools) > 0 {
		requestBody["tools"] = tools
		requestBody["tool_choice"] = "auto"
	}

	body, err := json.Marshal(requestBody)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal request: %w", err)
	}

	chatURL := strings.TrimRight(endpoint, "/")
	if !strings.HasSuffix(chatURL, "/chat/completions") {
		chatURL += "/chat/completions"
	}

	resp, err := s.doAIRequest(chatURL, apiKey, body)
	if err != nil {
		return nil, nil, err
	}

	var apiResp openAIChatToolResponse
	if err := json.Unmarshal(resp, &apiResp); err != nil {
		return nil, nil, fmt.Errorf("parse response: %w", err)
	}
	if len(apiResp.Choices) == 0 {
		return nil, nil, fmt.Errorf("no response from AI model")
	}

	assistantMessage := map[string]any{
		"role":    "assistant",
		"content": extractAIContent(apiResp.Choices[0].Message.Content),
	}
	if len(apiResp.Choices[0].Message.ToolCalls) > 0 {
		assistantMessage["tool_calls"] = apiResp.Choices[0].Message.ToolCalls
	}

	return &apiResp, assistantMessage, nil
}

func (s *AIService) doAIRequest(chatURL, apiKey string, body []byte) ([]byte, error) {
	request, err := http.NewRequest("POST", chatURL, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}

	request.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(apiKey) != "" {
		request.Header.Set("Authorization", "Bearer "+apiKey)
	}

	client := s.aiHTTPClient()
	response, err := client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("API request failed: %w", err)
	}
	defer response.Body.Close()

	respBody, err := readAIResponseBody(response.Body)
	if err != nil {
		return nil, fmt.Errorf("read response: %w", err)
	}

	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		message := strings.TrimSpace(string(respBody))
		if len(message) > 2048 {
			message = message[:2048]
		}
		return nil, fmt.Errorf("API returned status %d: %s", response.StatusCode, message)
	}

	return respBody, nil
}

func buildToolDefinition(name, description string, parameters map[string]any) openAIToolDefinition {
	return openAIToolDefinition{
		Type: "function",
		Function: openAIToolFunction{
			Name:        name,
			Description: description,
			Parameters:  parameters,
		},
	}
}

func extractAIContent(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case []any:
		parts := make([]string, 0, len(value))
		for _, item := range value {
			entry, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if text, ok := entry["text"].(string); ok {
				parts = append(parts, text)
			}
		}
		return strings.Join(parts, "\n")
	default:
		return ""
	}
}

func sortedTouchedSheetIDs(items map[int64]struct{}) []int64 {
	result := make([]int64, 0, len(items))
	for sheetID := range items {
		result = append(result, sheetID)
	}
	sort.Slice(result, func(i, j int) bool { return result[i] < result[j] })
	return result
}

func buildQuerySheetSummary(sheetName string, returnedRows, totalRows, columnCount int, hasMore bool) string {
	if totalRows == 0 && columnCount > 0 {
		return fmt.Sprintf("已查询工作表 %s：当前只有表头/列定义，共 %d 列，没有数据行", sheetName, columnCount)
	}
	if hasMore {
		return fmt.Sprintf("已查询工作表 %s，返回 %d/%d 行数据，仍有后续数据", sheetName, returnedRows, totalRows)
	}
	return fmt.Sprintf("已查询工作表 %s，返回 %d/%d 行数据，已到最后一页", sheetName, returnedRows, totalRows)
}

func compactAITraceData(data any) any {
	encoded, err := json.Marshal(data)
	if err != nil {
		return data
	}
	var normalized any
	if err := json.Unmarshal(encoded, &normalized); err != nil {
		return data
	}
	return compactAITraceValue(normalized, 0)
}

func compactAITraceValue(value any, depth int) any {
	if depth > 5 {
		return "[nested data omitted]"
	}
	switch typed := value.(type) {
	case map[string]any:
		result := make(map[string]any, len(typed)+1)
		truncated := make(map[string]any)
		for key, item := range typed {
			if items, ok := item.([]any); ok {
				limit := aiTraceCollectionLimit(key)
				shown := minInt(len(items), limit)
				preview := make([]any, 0, shown)
				for index := 0; index < shown; index++ {
					preview = append(preview, compactAITraceValue(items[index], depth+1))
				}
				result[key] = preview
				if len(items) > shown {
					truncated[key] = map[string]any{"shown": shown, "total": len(items), "omitted": len(items) - shown}
				}
				continue
			}
			result[key] = compactAITraceValue(item, depth+1)
		}
		if len(truncated) > 0 {
			result["_trace_truncated"] = truncated
		}
		return result
	case []any:
		shown := minInt(len(typed), 10)
		result := make([]any, 0, shown)
		for index := 0; index < shown; index++ {
			result = append(result, compactAITraceValue(typed[index], depth+1))
		}
		return result
	case string:
		if len([]rune(typed)) > 2000 {
			return string([]rune(typed)[:2000]) + "...[truncated]"
		}
		return typed
	default:
		return typed
	}
}

func aiTraceCollectionLimit(key string) int {
	switch key {
	case "rows", "matches", "workbooks", "sheets":
		return 5
	case "columns":
		return 20
	case "operations", "pending_operations":
		return 10
	default:
		return 10
	}
}

func buildAISheetProfile(columns []sheetColumnPayload, rows []aiPreviewRow, requestedColumns []string) map[string]any {
	selectedColumns := columns
	if len(requestedColumns) > 0 {
		selectedColumns = make([]sheetColumnPayload, 0, len(requestedColumns))
		seen := make(map[string]struct{}, len(requestedColumns))
		for _, reference := range requestedColumns {
			key, _ := resolveColumnReference(reference, columns)
			if key == "" {
				key = strings.TrimSpace(reference)
			}
			if _, exists := seen[key]; exists {
				continue
			}
			for _, column := range columns {
				if column.Key == key {
					selectedColumns = append(selectedColumns, column)
					seen[key] = struct{}{}
					break
				}
			}
		}
	}

	profiles := make([]map[string]any, 0, len(selectedColumns))
	for _, column := range selectedColumns {
		nonEmpty := 0
		numericValues := make([]float64, 0, len(rows))
		valueCounts := make(map[string]int)
		for _, row := range rows {
			value, ok := row.Data[column.Key]
			if !ok || value == nil || strings.TrimSpace(fmt.Sprintf("%v", value)) == "" {
				continue
			}
			nonEmpty++
			displayValue := strings.TrimSpace(fmt.Sprintf("%v", value))
			if runes := []rune(displayValue); len(runes) > 120 {
				displayValue = string(runes[:120]) + "..."
			}
			valueCounts[displayValue]++
			if number, ok := toFloat64(value); ok {
				numericValues = append(numericValues, number)
			}
		}

		type valueCount struct {
			Value string
			Count int
		}
		counts := make([]valueCount, 0, len(valueCounts))
		for value, count := range valueCounts {
			counts = append(counts, valueCount{Value: value, Count: count})
		}
		sort.Slice(counts, func(i, j int) bool {
			if counts[i].Count == counts[j].Count {
				return counts[i].Value < counts[j].Value
			}
			return counts[i].Count > counts[j].Count
		})
		topValues := make([]map[string]any, 0, minInt(len(counts), 5))
		for index := 0; index < len(counts) && index < 5; index++ {
			topValues = append(topValues, map[string]any{"value": counts[index].Value, "count": counts[index].Count})
		}

		profile := map[string]any{
			"key":            column.Key,
			"name":           column.Name,
			"type":           column.Type,
			"non_empty":      nonEmpty,
			"empty":          len(rows) - nonEmpty,
			"distinct_count": len(valueCounts),
			"top_values":     topValues,
		}
		if len(numericValues) > 0 {
			profile["numeric"] = map[string]any{
				"count": len(numericValues),
				"sum":   sumFloat64(numericValues),
				"avg":   sumFloat64(numericValues) / float64(len(numericValues)),
				"min":   minFloat64(numericValues),
				"max":   maxFloat64(numericValues),
			}
		}
		profiles = append(profiles, profile)
	}

	return map[string]any{
		"total_rows":      len(rows),
		"column_count":    len(selectedColumns),
		"column_profiles": profiles,
	}
}

func (s *AIService) toolGetUserContext(userID int64, args map[string]any) (*toolExecutionResult, error) {
	limit, _ := intArgWithDefault(args, "limit", 50)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	context, err := s.buildUserContextSnapshot(userID, limit)
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{Data: context, Summary: "已获取当前用户的工作簿上下文"}, nil
}

func (s *AIService) toolQuerySheet(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return nil, err
	}

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}

	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}
	startRow, _ := intArgWithDefault(args, "start_row", 0)
	if startRow < 0 {
		startRow = 0
	}
	limit, _ := intArgWithDefault(args, "limit", 100)
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	columnKeys := stringSliceArg(args, "column_keys")
	columnFilter := make(map[string]struct{}, len(columnKeys))
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	if columns, rows, err = scopeAgentRead(args, sheet, columns, rows); err != nil {
		return nil, err
	}
	for _, reference := range columnKeys {
		key, _ := resolveColumnReference(reference, columns)
		if key == "" {
			key = strings.TrimSpace(reference)
		}
		if key != "" {
			columnFilter[key] = struct{}{}
		}
	}
	includeProfile := startRow == 0
	if value, exists := args["include_profile"]; exists {
		if parsed, ok := value.(bool); ok {
			includeProfile = parsed
		}
	}

	visiblePreviewRows, err := s.buildVisiblePreviewRows(userID, sheet, columns, rows)
	if err != nil {
		return nil, err
	}
	projectedRows := make([]aiPreviewRow, 0, len(visiblePreviewRows))
	for _, row := range visiblePreviewRows {
		if len(row.Data) == 0 {
			continue
		}
		data := row.Data
		if len(columnFilter) > 0 {
			nextData := make(map[string]any, len(columnFilter))
			for key := range columnFilter {
				if value, ok := data[key]; ok {
					nextData[key] = value
				}
			}
			data = nextData
		}
		if len(data) == 0 {
			continue
		}
		row.Data = data
		projectedRows = append(projectedRows, row)
	}

	pageRows := make([]map[string]any, 0, limit)
	pageEndIndex := len(projectedRows)
	metaIdx := extractSnapshotCellMetaIndex(sheet.Config, columns)
	cellFilter, _ := s.buildSheetCellFilter(userID, sheet)
	for index, row := range projectedRows {
		if row.Row < startRow {
			continue
		}
		rowEntry := map[string]any{
			"row":         row.Row,
			"source_row":  row.SourceRow,
			"display_row": row.DisplayRow,
			"data":        row.Data,
		}
		rowLinks := map[string]*CellHyperlinkMeta{}
		rowFormats := map[string]*CellFormatMeta{}
		rowFormulas := map[string]string{}
		for key := range row.Data {
			if link := metaIdx.hyperlink(row.Row, key); link != nil {
				rowLinks[key] = link
			}
			if fmtMeta := metaIdx.format(row.Row, key); fmtMeta != nil {
				rowFormats[key] = fmtMeta
			}
			if f := metaIdx.formula(row.Row, key); f != "" &&
				(cellFilter.matrix == nil || !protectionHidesFormula(cellFilter.protections, row.Row, key, userID, cellFilter.isAdmin, cellFilter.departmentSet)) {
				rowFormulas[key] = f
			}
		}
		if len(rowLinks) > 0 {
			rowEntry["hyperlinks"] = rowLinks
		}
		if len(rowFormats) > 0 {
			rowEntry["formats"] = rowFormats
		}
		if len(rowFormulas) > 0 {
			rowEntry["formulas"] = rowFormulas
		}
		pageRows = append(pageRows, rowEntry)
		if len(pageRows) >= limit {
			pageEndIndex = index + 1
			break
		}
	}
	hasMore := pageEndIndex < len(projectedRows)
	var nextStartRow any
	if hasMore && len(pageRows) > 0 {
		lastRow, _ := pageRows[len(pageRows)-1]["row"].(int)
		nextStartRow = lastRow + 1
	}

	snapshotRows := extractRowsFromSnapshot(sheet.Config, columns)
	dataSource := "rows"
	if len(snapshotRows) > 0 && len(rows) > 0 {
		dataSource = "snapshot+rows"
	} else if len(snapshotRows) > 0 {
		dataSource = "snapshot"
	}
	data := map[string]any{
		"sheet_id":         sheet.ID,
		"sheet_name":       sheet.Name,
		"columns":          columns,
		"header_row":       columns,
		"rows":             pageRows,
		"start_row":        startRow,
		"returned_rows":    len(pageRows),
		"total_rows":       len(projectedRows),
		"has_more":         hasMore,
		"next_start_row":   nextStartRow,
		"header_only":      len(projectedRows) == 0 && len(columns) > 0,
		"data_source":      dataSource,
		"profile_included": includeProfile,
	}
	if includeProfile {
		data["profile"] = buildAISheetProfile(columns, projectedRows, columnKeys)
	}

	return &toolExecutionResult{
		Data:            data,
		TouchedSheetIDs: []int64{sheet.ID},
		Summary:         buildQuerySheetSummary(sheet.Name, len(pageRows), len(projectedRows), len(columns), hasMore),
	}, nil
}

// spreadsheetNameSearchWorkbookLimit bounds how many workbooks a name search
// inspects. Name matching only needs workbook/sheet metadata, so this stays high
// without loading any row data.
const spreadsheetNameSearchWorkbookLimit = 1000

func (s *AIService) toolSearchSpreadsheets(userID int64, args map[string]any) (*toolExecutionResult, error) {
	keywords := normalizeSearchKeywords(stringSliceArg(args, "keywords"))
	if len(keywords) == 0 {
		return nil, fmt.Errorf("keywords is required")
	}
	mode, _ := stringArgWithDefault(args, "mode", "any")
	limit, _ := intArgWithDefault(args, "limit", 20)
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	access := s.permService.NewAccessScope()
	matches := make([]map[string]any, 0, limit)
	touched := make(map[int64]struct{})
	seen := make(map[int64]bool)
	hasMore := false
	scan := func(id int64) error {
		if seen[id] {
			return nil
		}
		seen[id] = true
		workbook, err := s.getSearchWorkbook(userID, id, access)
		if err != nil {
			return err
		}
		for _, sheet := range workbook.Sheets {
			if !spreadsheetNameMatches(workbook.Name, sheet.Name, keywords, mode) {
				continue
			}
			columns, err := parseSheetColumns(sheet.Columns)
			if err != nil {
				return err
			}
			matches = append(matches, map[string]any{"workbook_id": id, "workbook_name": workbook.Name,
				"sheet_id": sheet.ID, "sheet_name": sheet.Name, "match_scope": "workbook_or_sheet_name", "columns": columns})
			touched[sheet.ID] = struct{}{}
			if len(matches) >= limit {
				hasMore = true
				return nil
			}
		}
		return nil
	}
	if id := openWorkbookIDArg(args); id > 0 {
		if err := scan(id); err != nil {
			return nil, err
		}
	}
	if len(matches) < limit {
		workbooks, total, err := s.sheetService.ListWorkbooks(userID, 1, spreadsheetNameSearchWorkbookLimit)
		if err != nil {
			return nil, err
		}
		hasMore = hasMore || total > int64(len(workbooks))
		for _, workbook := range workbooks {
			if err := scan(workbook.ID); err != nil {
				hasMore = true
				continue
			}
			if len(matches) >= limit {
				break
			}
		}
	}
	result := buildSpreadsheetSearchResult(keywords, mode, limit, matches, touched)
	data := result.Data.(map[string]any)
	data["has_more"], data["search_order"] = hasMore, "open_workbook_first"
	return result, nil
}

func buildSpreadsheetSearchResult(keywords []string, mode string, limit int, matches []map[string]any, touched map[int64]struct{}) *toolExecutionResult {
	return &toolExecutionResult{
		Data: map[string]any{
			"keywords": keywords,
			"mode":     normalizeSearchMode(mode),
			"limit":    limit,
			"matches":  matches,
		},
		TouchedSheetIDs: sortedTouchedSheetIDs(touched),
		Summary:         fmt.Sprintf("已在 %d 个位置找到关键字", len(matches)),
	}
}

func spreadsheetNameMatches(workbookName, sheetName string, keywords []string, mode string) bool {
	target := strings.ToLower(workbookName + " " + sheetName)
	matched := 0
	for _, keyword := range keywords {
		if strings.Contains(target, strings.ToLower(keyword)) {
			matched++
		}
	}
	if normalizeSearchMode(mode) == "all" {
		return matched == len(keywords)
	}
	return matched > 0
}

func (s *AIService) toolSearchSheetRows(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	query := make(map[string]any, len(args)+1)
	for key, value := range args {
		query[key] = value
	}
	query["scope"] = "all" // exact sheet_id bypasses account-wide enumeration
	result, err := s.toolSearchSheetContent(userID, query)
	if err != nil {
		return nil, err
	}
	data := result.Data.(map[string]any)
	data["sheet_id"] = sheetID
	data["rows"] = data["matches"]
	delete(data, "matches")
	if rows, ok := data["rows"].([]map[string]any); ok && len(rows) > 0 {
		data["sheet_name"] = rows[0]["sheet_name"]
	}
	result.Data = data
	return result, nil
}

func (s *AIService) toolLookupSheetRecords(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return nil, err
	}

	criteria := mapArg(args, "criteria")
	if len(criteria) == 0 {
		return nil, fmt.Errorf("criteria is required")
	}
	matchMode, _ := stringArgWithDefault(args, "match_mode", "contains")
	returnColumns := stringSliceArg(args, "return_columns")
	limit, _ := intArgWithDefault(args, "limit", 20)
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	if columns, rows, err = scopeAgentRead(args, sheet, columns, rows); err != nil {
		return nil, err
	}
	previewRows := buildAIPreviewRows(sheet, columns, rows)
	candidates := make([]aiPreviewRow, 0, len(previewRows))
	for _, row := range previewRows {
		if !criteriaMayMatchRow(row.Data, criteria) {
			continue
		}
		candidates = append(candidates, row)
	}
	filter, err := s.buildSheetCellFilter(userID, sheet)
	if err != nil {
		return nil, err
	}

	results := make([]map[string]any, 0, limit)
	for _, row := range candidates {
		visible, err := s.visibleRowData(userID, sheetID, row.Row, row.Data, filter)
		if err != nil {
			return nil, err
		}
		matchedFields := collectCriteriaMatches(visible, columns, criteria, matchMode)
		if len(matchedFields) == 0 {
			continue
		}

		results = append(results, map[string]any{
			"sheet_id":       sheetID,
			"sheet_name":     sheet.Name,
			"row":            row.Row,
			"display_row":    row.DisplayRow,
			"matched_fields": matchedFields,
			"data":           filterRowDataByColumns(visible, columns, returnColumns),
		})
		if len(results) >= limit {
			break
		}
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"sheet_id":     sheetID,
			"sheet_name":   sheet.Name,
			"criteria":     criteria,
			"match_mode":   normalizeLookupMode(matchMode),
			"limit":        limit,
			"matched_rows": len(results),
			"rows":         results,
		},
		TouchedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("matched %d records in %s", len(results), sheet.Name),
	}, nil
}

func (s *AIService) toolCalculateSheetMetrics(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetViewAccess(userID, sheetID); err != nil {
		return nil, err
	}
	columnKeys := normalizeSearchKeywords(stringSliceArg(args, "column_keys"))
	if len(columnKeys) == 0 {
		return nil, fmt.Errorf("column_keys is required")
	}
	metrics := normalizeSearchKeywords(stringSliceArg(args, "metrics"))
	if len(metrics) == 0 {
		return nil, fmt.Errorf("metrics is required")
	}
	keywords := normalizeSearchKeywords(stringSliceArg(args, "keywords"))
	mode, _ := stringArgWithDefault(args, "mode", "any")

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	if columns, rows, err = scopeAgentRead(args, sheet, columns, rows); err != nil {
		return nil, err
	}
	previewRows, err := s.buildVisiblePreviewRows(userID, sheet, columns, rows)
	if err != nil {
		return nil, err
	}
	filteredRows := make([]aiPreviewRow, 0, len(previewRows))
	for _, row := range previewRows {
		if len(keywords) == 0 || len(collectRowKeywordMatches(row.Data, columns, keywords, mode)) > 0 {
			filteredRows = append(filteredRows, row)
		}
	}

	calculations := make(map[string]map[string]any, len(columnKeys))
	for _, columnKey := range columnKeys {
		values := make([]float64, 0, len(filteredRows))
		nonEmptyCount := 0
		for _, row := range filteredRows {
			value, ok := row.Data[columnKey]
			if !ok || value == nil || strings.TrimSpace(fmt.Sprintf("%v", value)) == "" {
				continue
			}
			nonEmptyCount++
			if numeric, ok := toFloat64(value); ok {
				values = append(values, numeric)
			}
		}

		columnMetrics := make(map[string]any)
		for _, metric := range metrics {
			switch metric {
			case "sum":
				columnMetrics[metric] = sumFloat64(values)
			case "avg":
				if len(values) == 0 {
					columnMetrics[metric] = nil
				} else {
					columnMetrics[metric] = sumFloat64(values) / float64(len(values))
				}
			case "min":
				columnMetrics[metric] = minFloat64(values)
			case "max":
				columnMetrics[metric] = maxFloat64(values)
			case "count":
				columnMetrics[metric] = len(values)
			case "count_non_empty":
				columnMetrics[metric] = nonEmptyCount
			}
		}
		calculations[columnKey] = columnMetrics
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"sheet_id":        sheetID,
			"sheet_name":      sheet.Name,
			"keywords":        keywords,
			"mode":            normalizeSearchMode(mode),
			"matched_rows":    len(filteredRows),
			"column_metrics":  calculations,
			"requested_stats": metrics,
		},
		TouchedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已完成工作表 %s 的快速计算，共统计 %d 行", sheet.Name, len(filteredRows)),
	}, nil
}

func (s *AIService) toolCalculateExpression(_ int64, args map[string]any) (*toolExecutionResult, error) {
	expression, err := stringArg(args, "expression")
	if err != nil {
		return nil, err
	}
	scale, _ := intArgWithDefault(args, "scale", 4)
	if scale < 0 {
		scale = 0
	}
	if scale > 8 {
		scale = 8
	}

	result, err := evaluateMathExpression(expression)
	if err != nil {
		return nil, err
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"expression":       expression,
			"result":           result,
			"formatted_result": formatComputedNumber(result, scale),
			"scale":            scale,
		},
		Summary: fmt.Sprintf("%s = %s", expression, formatComputedNumber(result, scale)),
	}, nil
}

func (s *AIService) toolInsertRow(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	row, err := intArg(args, "row")
	if err != nil {
		return nil, err
	}
	rowValues := mapArg(args, "row_values")
	if len(rowValues) == 0 {
		rowValues = mapArg(args, "values")
	}

	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}
	operation, err := s.resolveSpreadsheetOperationForExecution(SpreadsheetOperation{
		Kind:      "insert_row",
		SheetID:   sheetID,
		Row:       row,
		RowValues: rowValues,
	})
	if err != nil {
		return nil, err
	}
	sheetID = operation.SheetID
	row = operation.Row
	rowValues = operation.RowValues

	_, existingRows, err := s.loadAgentRowsByID(sheetID)
	if err != nil {
		return nil, err
	}
	isEmptySheet := len(existingRows) == 0
	targetPermissionRow := row
	if !isEmptySheet && row > 0 {
		targetPermissionRow = row - 1
	}
	if err := s.validateRowWriteAccess(userID, sheetID, targetPermissionRow); err != nil {
		return nil, err
	}
	for key := range rowValues {
		if err := s.validateCellWriteAccess(userID, sheetID, row, key); err != nil {
			return nil, err
		}
	}

	inherited := map[string]any{}
	if !isEmptySheet {
		afterRow := row - 1
		if err := s.sheetService.InsertRowWithSource(userID, sheetID, afterRow, "ai"); err != nil {
			return nil, err
		}
		inherited = s.inheritRowFormulas(userID, sheetID, row, rowValues)
	}
	writeValues := make(map[string]any, len(rowValues)+len(inherited))
	for key, value := range inherited {
		writeValues[key] = value
	}
	for key, value := range rowValues {
		writeValues[key] = value
	}

	if len(writeValues) > 0 {
		changes := make([]model.CellUpdate, 0, len(writeValues))
		for key, value := range writeValues {
			raw, err := json.Marshal(value)
			if err != nil {
				return nil, fmt.Errorf("marshal inserted row value: %w", err)
			}
			changes = append(changes, model.CellUpdate{SheetID: sheetID, Row: row, Col: key, Value: raw})
		}
		if err := s.sheetService.UpdateCellsWithSource(userID, changes, "ai"); err != nil {
			return nil, err
		}
	}

	return &toolExecutionResult{
		Data:            map[string]any{"ok": true, "sheet_id": sheetID, "row": row, "row_values": rowValues, "inherited_formulas": inherited},
		TouchedSheetIDs: []int64{sheetID},
		ChangedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已插入第 %d 行", row+1),
	}, nil
}

func (s *AIService) toolDeleteRow(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	row, err := intArg(args, "row")
	if err != nil {
		return nil, err
	}

	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}
	operation, err := s.resolveSpreadsheetOperationForExecution(SpreadsheetOperation{
		Kind:    "delete_row",
		SheetID: sheetID,
		Row:     row,
	})
	if err != nil {
		return nil, err
	}
	sheetID = operation.SheetID
	row = operation.Row

	if err := s.validateRowWriteAccess(userID, sheetID, row); err != nil {
		return nil, err
	}
	if err := s.sheetService.DeleteRowWithSource(userID, sheetID, row, "ai"); err != nil {
		return nil, err
	}

	return &toolExecutionResult{Data: map[string]any{"ok": true, "sheet_id": sheetID, "row": row}, TouchedSheetIDs: []int64{sheetID}, ChangedSheetIDs: []int64{sheetID}, Summary: fmt.Sprintf("已删除第 %d 行", row+1)}, nil
}

func (s *AIService) toolInsertColumn(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	columnKey, err := stringArg(args, "column_key")
	if err != nil {
		return nil, err
	}
	columnName, err := stringArg(args, "column_name")
	if err != nil {
		return nil, err
	}
	columnType, _ := stringArgWithDefault(args, "column_type", "text")
	insertAfter, _ := stringArgWithDefault(args, "insert_after_column_key", "")
	formulaTemplate, _ := stringArgWithDefault(args, "formula_template", "")
	value, hasValue := args["value"]

	operation := SpreadsheetOperation{
		Kind:                 "insert_column",
		SheetID:              sheetID,
		ColumnKey:            columnKey,
		ColumnName:           columnName,
		ColumnType:           columnType,
		InsertAfterColumnKey: insertAfter,
		FormulaTemplate:      formulaTemplate,
	}
	if hasValue {
		operation.Value = value
	}

	touched, err := s.executeSpreadsheetOperations(userID, []SpreadsheetOperation{operation})
	if err != nil {
		return nil, err
	}

	return &toolExecutionResult{Data: map[string]any{"ok": true, "sheet_id": sheetID, "column_key": columnKey}, TouchedSheetIDs: touched, ChangedSheetIDs: touched, Summary: fmt.Sprintf("已新增列 %s", columnKey)}, nil
}

func (s *AIService) toolGenerateReport(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}

	filename, _ := stringArgWithDefault(args, "filename", fmt.Sprintf("sheet-%d-report.xlsx", sheetID))
	attachment, url, err := s.GenerateSheetReport(userID, sheetID, filename)
	if err != nil {
		return nil, err
	}

	return &toolExecutionResult{Data: map[string]any{
		"attachment_id": attachment.ID,
		"filename":      attachment.Filename,
		"download_url":  url,
	}, Summary: fmt.Sprintf("已生成报表 %s", attachment.Filename)}, nil
}

func (s *AIService) toolScheduleDailyReport(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.scheduleService == nil {
		return nil, fmt.Errorf("schedule service is not available")
	}
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetExportAccess(userID, sheetID); err != nil {
		return nil, err
	}
	timeOfDay, err := stringArg(args, "time")
	if err != nil {
		return nil, err
	}
	timezone, _ := stringArgWithDefault(args, "timezone", "Asia/Shanghai")
	filenameTemplate, _ := stringArgWithDefault(args, "filename_template", fmt.Sprintf("sheet-%d-daily-report", sheetID))

	schedule, err := s.scheduleService.CreateDailyReportSchedule(userID, sheetID, timeOfDay, timezone, filenameTemplate)
	if err != nil {
		return nil, err
	}

	return &toolExecutionResult{Data: map[string]any{
		"schedule_id":       schedule.ID,
		"sheet_id":          schedule.SheetID,
		"cron_expr":         schedule.CronExpr,
		"timezone":          schedule.Timezone,
		"filename_template": schedule.FilenameTemplate,
	}, Summary: fmt.Sprintf("已创建每日 %s (%s) 的定时报表任务", timeOfDay, timezone)}, nil
}

func (s *AIService) GenerateSheetReport(userID, sheetID int64, filename string) (*model.Attachment, string, error) {
	exportFile, err := s.sheetService.BuildSheetExportFile(userID, sheetID, filename)
	if err != nil {
		return nil, "", err
	}

	attachment, url, err := s.uploadService.UploadBytes(exportFile.Filename, exportFile.ContentType, exportFile.Data, userID)
	if err != nil {
		return nil, "", err
	}

	return attachment, url, nil
}

func (s *AIService) toolPreviewSpreadsheetPlan(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if _, ok := args["operations"]; ok {
		return s.previewAgentOperations(userID, args)
	}
	workbookID, err := int64Arg(args, "workbook_id")
	if err != nil {
		return nil, err
	}
	sheetIDs, err := int64SliceArg(args, "sheet_ids")
	if err != nil {
		return nil, err
	}
	prompt, err := stringArg(args, "prompt")
	if err != nil {
		return nil, err
	}

	workbook, err := s.sheetService.GetWorkbook(workbookID, userID)
	if err != nil {
		return nil, err
	}
	visibleSheets := make(map[int64]struct{}, len(workbook.Sheets))
	for _, sheet := range workbook.Sheets {
		visibleSheets[sheet.ID] = struct{}{}
	}
	for _, sheetID := range sheetIDs {
		if _, ok := visibleSheets[sheetID]; !ok {
			return nil, fmt.Errorf("sheet %d is not accessible", sheetID)
		}
	}

	assistantID, _ := int64Arg(args, "_assistant_id")
	result, err := s.PreviewSpreadsheetPlan(userID, assistantID, &SpreadsheetPlanRequest{WorkbookID: workbookID, SheetIDs: sheetIDs, Prompt: prompt})
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{Data: result, Summary: fmt.Sprintf("已生成 %d 条待确认修改", len(result.Operations)), PendingOperations: result.Operations}, nil
}

func (s *AIService) toolCreateWorkbook(userID int64, args map[string]any) (*toolExecutionResult, error) {
	name, err := stringArg(args, "name")
	if err != nil {
		return nil, err
	}
	description, _ := stringArgWithDefault(args, "description", "")

	workbook := &model.Workbook{
		Name:    name,
		OwnerID: userID,
	}
	if description != "" {
		workbook.Description = &description
	}

	if err := s.sheetService.CreateWorkbookForUserWithSource(userID, workbook, "ai", "AI 创建工作簿"); err != nil {
		return nil, fmt.Errorf("创建工作簿失败: %w", err)
	}

	return &toolExecutionResult{
		Data:             map[string]any{"ok": true, "workbook_id": workbook.ID, "name": workbook.Name},
		ResourcesChanged: true,
		Summary:          fmt.Sprintf("已创建工作簿「%s」(ID:%d)", workbook.Name, workbook.ID),
	}, nil
}

func (s *AIService) toolCreateSheet(userID int64, args map[string]any) (*toolExecutionResult, error) {
	workbookID, err := int64Arg(args, "workbook_id")
	if err != nil {
		return nil, err
	}
	name, err := stringArg(args, "name")
	if err != nil {
		return nil, err
	}

	sheet := &model.Sheet{
		WorkbookID: workbookID,
		Name:       name,
	}

	columnsRaw, hasColumns := args["columns"]
	if hasColumns {
		columns, err := normalizeAgentSheetColumns(columnsRaw)
		if err != nil {
			return nil, err
		}
		finalJSON, err := json.Marshal(columns)
		if err != nil {
			return nil, fmt.Errorf("列定义序列化失败: %w", err)
		}
		sheet.Columns = finalJSON
	}

	if err := s.sheetService.CreateSheetForUserWithSource(userID, sheet, "ai", "AI 创建工作表"); err != nil {
		return nil, fmt.Errorf("创建工作表失败: %w", err)
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"ok":          true,
			"sheet_id":    sheet.ID,
			"workbook_id": workbookID,
			"name":        sheet.Name,
			"columns":     json.RawMessage(sheet.Columns),
			"hint":        fmt.Sprintf("Use sheet_id=%d (NOT workbook_id=%d) for insert_row, update_cell, query_sheet, etc.", sheet.ID, workbookID),
		},
		TouchedSheetIDs:  []int64{sheet.ID},
		ChangedSheetIDs:  []int64{sheet.ID},
		ResourcesChanged: true,
		Summary:          fmt.Sprintf("已在工作簿(ID:%d)中创建工作表「%s」(ID:%d)", workbookID, sheet.Name, sheet.ID),
	}, nil
}

func (s *AIService) toolUpdateWorkbook(userID int64, args map[string]any) (*toolExecutionResult, error) {
	workbookID, err := int64Arg(args, "workbook_id")
	if err != nil {
		return nil, err
	}

	workbook, err := s.sheetRepo.GetWorkbook(workbookID)
	if err != nil {
		return nil, fmt.Errorf("工作簿不存在: %w", err)
	}

	if name, _ := stringArgWithDefault(args, "name", ""); name != "" {
		workbook.Name = name
	}
	if description, _ := stringArgWithDefault(args, "description", ""); description != "" {
		workbook.Description = &description
	}

	if err := s.sheetService.UpdateWorkbookForUser(userID, workbook); err != nil {
		return nil, fmt.Errorf("更新工作簿失败: %w", err)
	}

	return &toolExecutionResult{
		Data:             map[string]any{"ok": true, "workbook_id": workbook.ID, "name": workbook.Name},
		ResourcesChanged: true,
		Summary:          fmt.Sprintf("已更新工作簿「%s」(ID:%d)", workbook.Name, workbook.ID),
	}, nil
}

func (s *AIService) toolUpdateSheetName(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	name, err := stringArg(args, "name")
	if err != nil {
		return nil, err
	}

	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, fmt.Errorf("工作表不存在: %w", err)
	}

	workbook, err := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err != nil {
		return nil, fmt.Errorf("工作簿不存在: %w", err)
	}
	canManage, err := s.permService.CanManageWorkbook(workbook, userID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, fmt.Errorf("没有权限修改该工作表")
	}

	sheet.Name = name
	if err := s.saveSheetAsUser(userID, sheet, "sheet.rename", "AI 重命名工作表"); err != nil {
		return nil, fmt.Errorf("重命名工作表失败: %w", err)
	}

	return &toolExecutionResult{
		Data:             map[string]any{"ok": true, "sheet_id": sheet.ID, "name": sheet.Name},
		TouchedSheetIDs:  []int64{sheet.ID},
		ChangedSheetIDs:  []int64{sheet.ID},
		ResourcesChanged: true,
		Summary:          fmt.Sprintf("已重命名工作表为「%s」(ID:%d)", sheet.Name, sheet.ID),
	}, nil
}

func (s *AIService) toolSetCellFormat(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	columnKey, err := stringArg(args, "column_key")
	if err != nil {
		return nil, err
	}
	rawFormat := firstStringValue(args, "format", "type", "column_type", "columnType")
	options := stringSliceArg(args, "options")
	if len(options) == 0 {
		options = splitColumnOptions(args["options"])
	}
	format := normalizeColumnType(rawFormat)
	if !isSupportedColumnType(format) {
		if inferred := splitColumnOptions(rawFormat); len(inferred) > 1 {
			format = "select"
			if len(options) == 0 {
				options = inferred
			}
		}
	}
	if format == "" && len(options) > 0 {
		format = "select"
	}
	currencyCode, _ := stringArgWithDefault(args, "currencyCode", "")
	if currencyCode == "" {
		currencyCode, _ = stringArgWithDefault(args, "currency_code", "")
	}

	validFormats := map[string]bool{
		"text": true, "number": true, "currency": true,
		"date": true, "percentage": true, "formula": true,
		"select": true, "checkbox": true, "image": true,
	}
	if !validFormats[format] {
		return nil, fmt.Errorf("不支持的格式类型: %s（支持 text/number/currency/date/percentage/formula/select/checkbox/image）", format)
	}
	if format == "select" && len(options) == 0 {
		return nil, fmt.Errorf("select 类型必须提供非空 options 数组")
	}
	if format == "checkbox" && len(options) == 0 {
		options = []string{"是", "否"}
	}
	optionColors, err := parseAgentOptionColors(args["option_colors"])
	if err != nil {
		return nil, err
	}
	searchable, hasSearchable := optionalBoolArg(args, "searchable")

	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, fmt.Errorf("工作表不存在: %w", err)
	}

	workbook, err := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err != nil {
		return nil, fmt.Errorf("工作簿不存在: %w", err)
	}
	canManage, err := s.permService.CanManageWorkbook(workbook, userID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, fmt.Errorf("没有权限修改该工作表")
	}

	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}

	found := false
	foundColIndex := -1
	finalSearchable := false
	finalCurrencyCode := ""
	for i, col := range columns {
		if strings.EqualFold(strings.TrimSpace(col.Key), strings.TrimSpace(columnKey)) || strings.EqualFold(strings.TrimSpace(col.Name), strings.TrimSpace(columnKey)) {
			columns[i].Type = format
			if format == "select" || format == "checkbox" {
				columns[i].Options = options
				columns[i].OptionColors = optionColors
				if format == "select" {
					if hasSearchable {
						columns[i].Searchable = searchable
					}
				} else {
					columns[i].Searchable = false
				}
			} else {
				columns[i].Options = nil
				columns[i].OptionColors = nil
				columns[i].Searchable = false
			}
			if format == "currency" && strings.TrimSpace(currencyCode) != "" {
				columns[i].CurrencyCode = strings.ToUpper(strings.TrimSpace(currencyCode))
			}
			columnKey = columns[i].Key
			finalSearchable = columns[i].Searchable
			finalCurrencyCode = columns[i].CurrencyCode
			foundColIndex = i
			found = true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("列 %s 不存在", columnKey)
	}

	// Also apply the column's visual number format into Univer snapshot styles
	// so currency/percentage/date/number/text formatting takes immediate visual effect.
	if foundColIndex >= 0 && (format == "currency" || format == "percentage" || format == "date" || format == "number" || format == "text") {
		if rows, rowErr := s.loadAgentRows(sheet); rowErr == nil {
			if configPayload, worksheet, cellData, snapErr := ensureAgentWorksheetSnapshot(sheet, columns, rows); snapErr == nil {
				styles, _ := configPayload["univerStyles"].(map[string]any)
				pattern := defaultNumberFormatForColumnType(format, finalCurrencyCode)
				colData, _ := worksheet["columnData"].(map[string]any)
				if colData == nil {
					colData = make(map[string]any)
				}
				colIdxStr := strconv.Itoa(foundColIndex)
				colMeta, _ := colData[colIdxStr].(map[string]any)
				if colMeta == nil {
					colMeta = make(map[string]any)
				}
				colStyle := resolveAgentInlineStyle(colMeta["s"], styles)
				if pattern == "" {
					delete(colStyle, "n")
				} else {
					colStyle["n"] = map[string]any{"pattern": pattern}
				}
				if len(colStyle) > 0 {
					colMeta["s"] = colStyle
				} else {
					delete(colMeta, "s")
				}
				colData[colIdxStr] = colMeta
				worksheet["columnData"] = colData

				for rowKeyStr, rawRow := range cellData {
					wsRow, convErr := strconv.Atoi(rowKeyStr)
					if convErr != nil || wsRow < 1 {
						continue
					}
					rowCells, _ := rawRow.(map[string]any)
					if rowCells == nil {
						continue
					}
					cell, _ := rowCells[colIdxStr].(map[string]any)
					if cell == nil {
						continue
					}
					cellStyle := resolveAgentInlineStyle(cell["s"], styles)
					if pattern == "" {
						delete(cellStyle, "n")
					} else {
						cellStyle["n"] = map[string]any{"pattern": pattern}
					}
					if len(cellStyle) > 0 {
						cell["s"] = cellStyle
					} else {
						delete(cell, "s")
					}
				}
				worksheet["cellData"] = cellData
				configPayload["univerSheetData"] = worksheet
				if nextConfig, marshalErr := json.Marshal(configPayload); marshalErr == nil {
					sheet.Config = nextConfig
				}
			}
		}
	}

	nextColumns, err := json.Marshal(columns)
	if err != nil {
		return nil, fmt.Errorf("序列化列定义失败: %w", err)
	}
	sheet.Columns = nextColumns
	if err := s.saveSheetAsUser(userID, sheet, "sheet.column.format", "AI 设置列格式"); err != nil {
		return nil, fmt.Errorf("更新列格式失败: %w", err)
	}

	return &toolExecutionResult{
		Data:            map[string]any{"ok": true, "sheet_id": sheetID, "column_key": columnKey, "format": format, "options": options, "option_colors": optionColors, "searchable": finalSearchable},
		TouchedSheetIDs: []int64{sheetID},
		ChangedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已将列 %s 的格式设为 %s", columnKey, format),
	}, nil
}

func (s *AIService) toolConfigureApprovalFlow(userID int64, args map[string]any) (*toolExecutionResult, error) {
	if s.automationService == nil {
		return nil, fmt.Errorf("审批服务尚未启用")
	}
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	name, err := stringArg(args, "name")
	if err != nil {
		return nil, err
	}
	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, fmt.Errorf("工作表不存在: %w", err)
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	columnReferences := stringSliceArg(args, "column_keys")
	if len(columnReferences) == 0 {
		return nil, fmt.Errorf("column_keys 至少需要一列")
	}
	columnKeys := make([]string, 0, len(columnReferences))
	seenColumns := make(map[string]struct{}, len(columnReferences))
	for _, reference := range columnReferences {
		key, _ := resolveColumnReference(reference, columns)
		if key == "" {
			return nil, fmt.Errorf("列 %s 不存在", reference)
		}
		if _, exists := seenColumns[key]; exists {
			continue
		}
		seenColumns[key] = struct{}{}
		columnKeys = append(columnKeys, key)
	}

	startRow, hasStart := intPtrArg(args, "start_row")
	endRow, hasEnd := intPtrArg(args, "end_row")
	if hasStart != hasEnd {
		return nil, fmt.Errorf("start_row 和 end_row 必须同时设置或同时省略")
	}
	if hasStart && (*startRow < 0 || *endRow < *startRow) {
		return nil, fmt.Errorf("审批行范围无效")
	}

	rawSteps, ok := args["approval_steps"]
	if !ok {
		return nil, fmt.Errorf("approval_steps 不能为空")
	}
	encodedSteps, err := json.Marshal(rawSteps)
	if err != nil {
		return nil, fmt.Errorf("审批步骤格式无效: %w", err)
	}
	var steps []model.AutomationApprovalStep
	if err := json.Unmarshal(encodedSteps, &steps); err != nil || len(steps) == 0 {
		return nil, fmt.Errorf("approval_steps 至少需要一个有效步骤")
	}

	actions := []model.AutomationAction{}
	notifySubmitter := true
	if value, exists := optionalBoolArg(args, "notify_submitter"); exists {
		notifySubmitter = value
	}
	if notifySubmitter {
		actions = append(actions, model.AutomationAction{
			Type: "notify", RecipientType: "trigger_user",
			TitleTemplate:   "审批通过：{{rule.name}}",
			MessageTemplate: "{{sheet.name}} 第 {{row.number}} 行的待审内容已正式写入。",
		})
	}
	enabled := true
	input := &model.AutomationRuleInput{
		Name: name, Description: strings.TrimSpace(firstStringValue(args, "description")),
		SheetID: &sheetID, TriggerType: "cell_change", WatchedColumns: columnKeys,
		Timezone: "Asia/Shanghai", ConditionLogic: "all",
		ApprovalSteps:  steps,
		ApprovalRanges: []model.AutomationApprovalRange{{StartRow: startRow, EndRow: endRow, Columns: columnKeys}},
		Actions:        actions, HoldChanges: true, Enabled: &enabled,
	}
	rule, err := s.automationService.CreateRule(userID, input)
	if err != nil {
		return nil, err
	}
	rangeText := "全部数据行"
	if startRow != nil && endRow != nil {
		rangeText = fmt.Sprintf("数据行 %d-%d", *startRow, *endRow)
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"ok": true, "rule_id": rule.ID, "rule_name": rule.Name, "sheet_id": sheetID,
			"column_keys": columnKeys, "range": rangeText, "approval_steps": len(steps),
		},
		TouchedSheetIDs: []int64{sheetID}, ResourcesChanged: true,
		Summary: fmt.Sprintf("已为工作表「%s」的 %s 配置审批流程「%s」", sheet.Name, rangeText, rule.Name),
	}, nil
}

func (s *AIService) toolFormatCellRange(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetID, err := int64Arg(args, "sheet_id")
	if err != nil {
		return nil, err
	}
	scope := strings.ToLower(strings.TrimSpace(firstStringValue(args, "scope")))
	if scope == "" {
		scope = "data"
	}
	if scope != "header" && scope != "data" && scope != "all" {
		return nil, fmt.Errorf("scope 必须是 header、data 或 all")
	}
	if err := s.ensureSheetEditAccess(userID, sheetID); err != nil {
		return nil, err
	}

	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, fmt.Errorf("工作表不存在: %w", err)
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	if len(columns) == 0 {
		return nil, fmt.Errorf("工作表没有可格式化的列")
	}

	columnIndexes, columnKeys, err := resolveFormatColumnIndexes(columns, stringSliceArg(args, "column_keys"))
	if err != nil {
		return nil, err
	}
	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, err
	}
	maxDataRow := -1
	for _, row := range rows {
		if row.RowIndex > maxDataRow {
			maxDataRow = row.RowIndex
		}
	}
	startRow, err := intArgWithDefault(args, "start_row", 0)
	if err != nil {
		return nil, err
	}
	defaultEndRow := maxDataRow
	if defaultEndRow < startRow {
		defaultEndRow = startRow
	}
	endRow, err := intArgWithDefault(args, "end_row", defaultEndRow)
	if err != nil {
		return nil, err
	}
	if startRow < 0 || endRow < startRow {
		if scope != "header" {
			return nil, fmt.Errorf("数据行范围无效")
		}
	}
	// Cap formatting to a sane ceiling while allowing pre-formatting blank rows
	// explicitly selected by the user beyond the last currently filled row.
	if endRow-startRow > 5000 {
		return nil, fmt.Errorf("单次最多格式化 5000 行，请缩小范围")
	}

	backgroundColor, err := optionalAgentColor(args, "background_color")
	if err != nil {
		return nil, err
	}
	textColor, err := optionalAgentColor(args, "text_color")
	if err != nil {
		return nil, err
	}
	borderColor, err := optionalAgentColor(args, "border_color")
	if err != nil {
		return nil, err
	}
	bold, hasBold := optionalBoolArg(args, "bold")
	italic, hasItalic := optionalBoolArg(args, "italic")
	underline, hasUnderline := optionalBoolArg(args, "underline")
	strikethrough, hasStrikethrough := optionalBoolArg(args, "strikethrough")
	wrap, hasWrap := optionalBoolArg(args, "wrap")
	clearFormat, _ := optionalBoolArg(args, "clear_format")
	fontFamily := strings.TrimSpace(firstStringValue(args, "font_family"))
	numberFormat := normalizeAgentNumberFormatPattern(firstStringValue(args, "number_format", "numberFormat", "num_fmt"))
	fontSize, hasFontSize, err := optionalNumberArg(args, "font_size", 8, 72)
	if err != nil {
		return nil, err
	}
	columnWidth, hasColumnWidth, err := optionalNumberArg(args, "column_width", 40, 500)
	if err != nil {
		return nil, err
	}
	rowHeight, hasRowHeight, err := optionalNumberArg(args, "row_height", 16, 240)
	if err != nil {
		return nil, err
	}
	horizontal := strings.ToLower(strings.TrimSpace(firstStringValue(args, "horizontal_alignment")))
	vertical := strings.ToLower(strings.TrimSpace(firstStringValue(args, "vertical_alignment")))
	borderStyle := strings.ToLower(strings.TrimSpace(firstStringValue(args, "border_style")))
	if horizontal != "" && horizontal != "left" && horizontal != "center" && horizontal != "right" {
		return nil, fmt.Errorf("horizontal_alignment 必须是 left、center 或 right")
	}
	if vertical != "" && vertical != "top" && vertical != "middle" && vertical != "bottom" {
		return nil, fmt.Errorf("vertical_alignment 必须是 top、middle 或 bottom")
	}
	if borderStyle != "" && borderColor == "" {
		borderColor = "#CBD5E1"
	}
	if borderColor != "" && borderStyle == "" {
		borderStyle = "thin"
	}
	if borderStyle != "" && agentBorderStyleValue(borderStyle) == 0 {
		return nil, fmt.Errorf("border_style 必须是 thin、dotted、dashed、double 或 thick")
	}
	styleRequested := clearFormat || numberFormat != "" || backgroundColor != "" || textColor != "" || hasBold || hasItalic || hasUnderline || hasStrikethrough || fontFamily != "" || hasWrap || hasFontSize || horizontal != "" || vertical != "" || borderColor != ""
	if !styleRequested && !hasColumnWidth && !hasRowHeight {
		return nil, fmt.Errorf("请至少提供一种数字格式、颜色、字体、对齐、边框、行高或列宽设置")
	}

	worksheetRows := make([]int, 0)
	if scope == "header" || scope == "all" {
		worksheetRows = append(worksheetRows, 0)
	}
	if (scope == "data" || scope == "all") && endRow >= startRow {
		for row := startRow; row <= endRow; row++ {
			worksheetRows = append(worksheetRows, row+1)
		}
	}
	if len(worksheetRows)*len(columnIndexes) > 20000 {
		return nil, fmt.Errorf("一次最多格式化 20000 个单元格，请缩小范围")
	}

	access, err := newSheetCellAccessCache(s.permService, userID, sheetID, sheet.Config, true)
	if err != nil {
		return nil, err
	}
	for _, worksheetRow := range worksheetRows {
		for index, columnIndex := range columnIndexes {
			columnKey := columnKeys[index]
			if !access.allowsCell(columnKey, worksheetRow, "write") {
				return nil, fmt.Errorf("没有权限格式化 %s%d", columns[columnIndex].Name, worksheetRow+1)
			}
			if protected, reason := access.checkProtection(columnKey, worksheetRow, userID); protected {
				return nil, fmt.Errorf("%s", reason)
			}
		}
	}

	configPayload, worksheet, cellData, err := ensureAgentWorksheetSnapshot(sheet, columns, rows)
	if err != nil {
		return nil, err
	}
	styles, _ := configPayload["univerStyles"].(map[string]any)
	for _, worksheetRow := range worksheetRows {
		rowKey := strconv.Itoa(worksheetRow)
		rowCells, _ := cellData[rowKey].(map[string]any)
		if rowCells == nil {
			rowCells = make(map[string]any)
			cellData[rowKey] = rowCells
		}
		for _, columnIndex := range columnIndexes {
			columnKey := strconv.Itoa(columnIndex)
			cell, _ := rowCells[columnKey].(map[string]any)
			if cell == nil {
				cell = make(map[string]any)
				rowCells[columnKey] = cell
			}
			if styleRequested {
				if clearFormat {
					delete(cell, "s")
				} else {
					style := resolveAgentInlineStyle(cell["s"], styles)
					applyAgentStylePatch(style, backgroundColor, textColor, borderColor, borderStyle, horizontal, vertical, bold, hasBold, italic, hasItalic, wrap, hasWrap, fontSize, hasFontSize)
					if hasUnderline {
						style["ul"] = map[string]any{"s": map[bool]int{true: 1, false: 0}[underline]}
					}
					if hasStrikethrough {
						style["st"] = map[string]any{"s": map[bool]int{true: 1, false: 0}[strikethrough]}
					}
					if fontFamily != "" {
						style["ff"] = fontFamily
					}
					if numberFormat != "" {
						if strings.EqualFold(numberFormat, "General") {
							delete(style, "n")
						} else {
							style["n"] = map[string]any{"pattern": numberFormat}
						}
					}
					cell["s"] = style
				}
			}
		}
	}
	worksheet["cellData"] = cellData

	if hasColumnWidth {
		columnData, _ := worksheet["columnData"].(map[string]any)
		if columnData == nil {
			columnData = make(map[string]any)
		}
		for _, columnIndex := range columnIndexes {
			columnData[strconv.Itoa(columnIndex)] = map[string]any{"w": columnWidth}
			columns[columnIndex].Width = columnWidth
		}
		worksheet["columnData"] = columnData
	}
	if hasRowHeight {
		rowData, _ := worksheet["rowData"].(map[string]any)
		if rowData == nil {
			rowData = make(map[string]any)
		}
		for _, worksheetRow := range worksheetRows {
			rowData[strconv.Itoa(worksheetRow)] = map[string]any{"h": rowHeight}
		}
		worksheet["rowData"] = rowData
	}
	configPayload["univerSheetData"] = worksheet

	nextConfig, err := json.Marshal(configPayload)
	if err != nil {
		return nil, fmt.Errorf("保存单元格样式失败: %w", err)
	}
	nextColumns, err := json.Marshal(columns)
	if err != nil {
		return nil, err
	}
	sheet.Config = nextConfig
	sheet.Columns = nextColumns
	if err := s.saveSheetAsUser(userID, sheet, "sheet.range.format", "AI 设置单元格样式"); err != nil {
		return nil, fmt.Errorf("更新单元格格式失败: %w", err)
	}

	return &toolExecutionResult{
		Data: map[string]any{
			"ok": true, "sheet_id": sheetID, "scope": scope, "column_keys": columnKeys,
			"start_row": startRow, "end_row": endRow, "formatted_cells": len(worksheetRows) * len(columnIndexes),
		},
		TouchedSheetIDs: []int64{sheetID},
		ChangedSheetIDs: []int64{sheetID},
		Summary:         fmt.Sprintf("已完成工作表样式设计，共更新 %d 个单元格", len(worksheetRows)*len(columnIndexes)),
	}, nil
}

func resolveFormatColumnIndexes(columns []sheetColumnPayload, requested []string) ([]int, []string, error) {
	if len(requested) == 0 {
		indexes := make([]int, len(columns))
		keys := make([]string, len(columns))
		for index, column := range columns {
			indexes[index] = index
			keys[index] = column.Key
		}
		return indexes, keys, nil
	}
	indexes := make([]int, 0, len(requested))
	keys := make([]string, 0, len(requested))
	seen := make(map[int]struct{})
	for _, reference := range requested {
		resolvedKey, _ := resolveColumnReference(reference, columns)
		found := -1
		for index, column := range columns {
			if (resolvedKey != "" && column.Key == resolvedKey) || strings.EqualFold(strings.TrimSpace(reference), strings.TrimSpace(column.Key)) || strings.EqualFold(strings.TrimSpace(reference), strings.TrimSpace(column.Name)) {
				found = index
				break
			}
		}
		if found < 0 {
			return nil, nil, fmt.Errorf("列 %s 不存在", reference)
		}
		if _, exists := seen[found]; exists {
			continue
		}
		seen[found] = struct{}{}
		indexes = append(indexes, found)
		keys = append(keys, columns[found].Key)
	}
	return indexes, keys, nil
}

func ensureAgentWorksheetSnapshot(sheet *model.Sheet, columns []sheetColumnPayload, rows []model.Row) (map[string]any, map[string]any, map[string]any, error) {
	configPayload := make(map[string]any)
	if len(sheet.Config) > 0 {
		if err := json.Unmarshal(sheet.Config, &configPayload); err != nil {
			return nil, nil, nil, fmt.Errorf("解析工作表配置失败: %w", err)
		}
	}
	worksheet, _ := configPayload["univerSheetData"].(map[string]any)
	if worksheet != nil {
		// An existing snapshot is what the editor shows; merging rows-table
		// values into it would resurrect cells the user has since cleared.
		rows = nil
	} else {
		worksheet = map[string]any{
			"id": fmt.Sprintf("sheet-%d", sheet.ID), "name": sheet.Name,
			"rowCount": 200, "columnCount": maxIntValue(len(columns), 26),
			"defaultColumnWidth": 140, "defaultRowHeight": 28,
			"rowData": map[string]any{}, "columnData": map[string]any{},
		}
	}
	cellData, _ := worksheet["cellData"].(map[string]any)
	if cellData == nil {
		cellData = make(map[string]any)
	}
	header, _ := cellData["0"].(map[string]any)
	if header == nil {
		header = make(map[string]any)
		cellData["0"] = header
	}
	for index, column := range columns {
		key := strconv.Itoa(index)
		if _, exists := header[key]; !exists {
			header[key] = map[string]any{"v": column.Name}
		}
	}
	maxWorksheetRow := 1
	for _, row := range rows {
		worksheetRow := row.RowIndex + 1
		if worksheetRow > maxWorksheetRow {
			maxWorksheetRow = worksheetRow
		}
		rowKey := strconv.Itoa(worksheetRow)
		rowCells, _ := cellData[rowKey].(map[string]any)
		if rowCells == nil {
			rowCells = make(map[string]any)
			cellData[rowKey] = rowCells
		}
		data := make(map[string]any)
		if len(row.Data) > 0 {
			_ = json.Unmarshal(row.Data, &data)
		}
		for columnIndex, column := range columns {
			cellKey := strconv.Itoa(columnIndex)
			if _, exists := rowCells[cellKey]; exists {
				continue
			}
			if value, exists := data[column.Key]; exists {
				rowCells[cellKey] = agentUniverCell(value)
			}
		}
	}
	existingRowCount, _ := worksheet["rowCount"].(float64)
	existingColumnCount, _ := worksheet["columnCount"].(float64)
	worksheet["rowCount"] = maxIntValue(maxIntValue(maxWorksheetRow+25, 200), int(existingRowCount))
	worksheet["columnCount"] = maxIntValue(maxIntValue(len(columns), 26), int(existingColumnCount))
	worksheet["cellData"] = cellData
	return configPayload, worksheet, cellData, nil
}

func agentUniverCell(value any) map[string]any {
	style := map[string]any(nil)
	if record, ok := value.(map[string]any); ok {
		if rawStyle, exists := record["style"].(map[string]any); exists {
			style = make(map[string]any)
			if color := strings.TrimSpace(fmt.Sprint(rawStyle["textColor"])); color != "" && color != "<nil>" {
				style["cl"] = map[string]any{"rgb": color}
			}
			if color := strings.TrimSpace(fmt.Sprint(rawStyle["backgroundColor"])); color != "" && color != "<nil>" {
				style["bg"] = map[string]any{"rgb": color}
			}
		}
		if raw, exists := record["value"]; exists {
			value = raw
		}
		if formula, exists := record["formula"].(string); exists && strings.TrimSpace(formula) != "" {
			value = formula
		}
	}
	cell := make(map[string]any)
	if formula, ok := value.(string); ok && strings.HasPrefix(strings.TrimSpace(formula), "=") {
		cell["f"] = formula
	} else {
		cell["v"] = value
		if encoded, err := json.Marshal(value); err == nil {
			if cellType := univerCellValueType(encoded); cellType != "" {
				cell["t"] = json.RawMessage(cellType)
			}
		}
	}
	if len(style) > 0 {
		cell["s"] = style
	}
	return cell
}

func resolveAgentInlineStyle(raw any, styles map[string]any) map[string]any {
	if style, ok := raw.(map[string]any); ok {
		encoded, _ := json.Marshal(style)
		result := make(map[string]any)
		_ = json.Unmarshal(encoded, &result)
		return result
	}
	if styleID, ok := raw.(string); ok && styles != nil {
		if style, ok := styles[styleID].(map[string]any); ok {
			encoded, _ := json.Marshal(style)
			result := make(map[string]any)
			_ = json.Unmarshal(encoded, &result)
			return result
		}
	}
	return make(map[string]any)
}

func applyAgentStylePatch(style map[string]any, backgroundColor, textColor, borderColor, borderStyle, horizontal, vertical string, bold, hasBold, italic, hasItalic, wrap, hasWrap bool, fontSize float64, hasFontSize bool) {
	if backgroundColor != "" {
		style["bg"] = map[string]any{"rgb": backgroundColor}
	}
	if textColor != "" {
		style["cl"] = map[string]any{"rgb": textColor}
	}
	if hasBold {
		style["bl"] = map[bool]int{true: 1, false: 0}[bold]
	}
	if hasItalic {
		style["it"] = map[bool]int{true: 1, false: 0}[italic]
	}
	if hasFontSize {
		style["fs"] = fontSize
	}
	if horizontal != "" {
		style["ht"] = map[string]int{"left": 1, "center": 2, "right": 3}[horizontal]
	}
	if vertical != "" {
		style["vt"] = map[string]int{"top": 1, "middle": 2, "bottom": 3}[vertical]
	}
	if hasWrap {
		style["tb"] = map[bool]int{true: 3, false: 1}[wrap]
	}
	if borderColor != "" {
		line := map[string]any{"s": agentBorderStyleValue(borderStyle), "cl": map[string]any{"rgb": borderColor}}
		style["bd"] = map[string]any{"t": line, "r": line, "b": line, "l": line}
	}
}

func optionalAgentColor(args map[string]any, key string) (string, error) {
	value := strings.ToUpper(strings.TrimSpace(firstStringValue(args, key)))
	if value == "" {
		return "", nil
	}
	if matched, _ := regexp.MatchString(`^#[0-9A-F]{6}([0-9A-F]{2})?$`, value); !matched {
		return "", fmt.Errorf("%s 必须使用 #RRGGBB 或 #RRGGBBAA 颜色", key)
	}
	return value, nil
}

func parseAgentOptionColors(value any) (map[string]sheetOptionColor, error) {
	if value == nil {
		return nil, nil
	}
	raw, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("option_colors 必须是对象")
	}
	result := make(map[string]sheetOptionColor, len(raw))
	for option, colorValue := range raw {
		option = strings.TrimSpace(option)
		if option == "" {
			continue
		}
		colorMap, ok := colorValue.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("选项 %s 的颜色配置必须是对象", option)
		}
		background := strings.ToUpper(strings.TrimSpace(firstStringValue(colorMap, "background_color", "backgroundColor", "background")))
		textColor := strings.ToUpper(strings.TrimSpace(firstStringValue(colorMap, "text_color", "textColor", "color")))
		for key, color := range map[string]string{"background_color": background, "text_color": textColor} {
			if color == "" {
				continue
			}
			if matched, _ := regexp.MatchString(`^#[0-9A-F]{6}([0-9A-F]{2})?$`, color); !matched {
				return nil, fmt.Errorf("选项 %s 的 %s 必须使用 #RRGGBB 或 #RRGGBBAA", option, key)
			}
		}
		result[option] = sheetOptionColor{BackgroundColor: background, TextColor: textColor}
	}
	if len(result) == 0 {
		return nil, nil
	}
	return result, nil
}

func optionalBoolArg(args map[string]any, key string) (bool, bool) {
	value, exists := args[key]
	if !exists || value == nil {
		return false, false
	}
	switch typed := value.(type) {
	case bool:
		return typed, true
	case string:
		parsed, err := strconv.ParseBool(strings.TrimSpace(typed))
		return parsed, err == nil
	default:
		return false, false
	}
}

func optionalNumberArg(args map[string]any, key string, minimum, maximum float64) (float64, bool, error) {
	value, exists := args[key]
	if !exists || value == nil {
		return 0, false, nil
	}
	number, ok := toFloat64(value)
	if !ok || number < minimum || number > maximum {
		return 0, false, fmt.Errorf("%s 必须在 %.0f 到 %.0f 之间", key, minimum, maximum)
	}
	return number, true, nil
}

func agentBorderStyleValue(value string) int {
	return map[string]int{"thin": 1, "dotted": 3, "dashed": 4, "double": 7, "thick": 13}[value]
}

func maxIntValue(left, right int) int {
	if left > right {
		return left
	}
	return right
}

func (s *AIService) toolCreateFinancialReport(userID int64, args map[string]any) (*toolExecutionResult, error) {
	sheetIDs, err := int64SliceArg(args, "source_sheet_ids")
	if err != nil {
		return nil, err
	}
	name, _ := stringArgWithDefault(args, "name", "")
	workbookID, sheetID, metricCount, err := s.CreateFinancialReportWorkbook(userID, name, sheetIDs)
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"ok":           true,
			"workbook_id":  workbookID,
			"sheet_id":     sheetID,
			"metric_count": metricCount,
			"open_url":     fmt.Sprintf("/sheets/%d/%d", workbookID, sheetID),
		},
		TouchedSheetIDs:  []int64{sheetID},
		ChangedSheetIDs:  []int64{sheetID},
		ResourcesChanged: true,
		Summary:          fmt.Sprintf("已创建财务分析工作簿，共生成 %d 项指标", metricCount),
	}, nil
}

func (s *AIService) toolListSummaryPages(userID int64, _ map[string]any) (*toolExecutionResult, error) {
	pages, err := s.ListAISummaryPages(userID)
	if err != nil {
		return nil, err
	}
	items := make([]map[string]any, 0, len(pages))
	for _, page := range pages {
		items = append(items, map[string]any{
			"summary_id":     page.ID,
			"title":          page.Title,
			"assistant_name": page.AssistantName,
			"updated_at":     page.UpdatedAt,
			"open_url":       fmt.Sprintf("/ai/summaries?selected=%d", page.ID),
		})
	}
	return &toolExecutionResult{
		Data:    map[string]any{"pages": items, "count": len(items)},
		Summary: fmt.Sprintf("已找到 %d 个 AI 汇总页面", len(items)),
	}, nil
}

func (s *AIService) toolCreateSummaryPage(userID int64, args map[string]any) (*toolExecutionResult, error) {
	title, err := stringArg(args, "title")
	if err != nil {
		return nil, err
	}
	workbookIDs, err := int64SliceArg(args, "workbook_ids")
	if err != nil {
		return nil, err
	}
	prompt, _ := stringArgWithDefault(args, "prompt", "")
	assistantID, _ := int64Arg(args, "_assistant_id")
	var assistantIDPtr *int64
	if assistantID > 0 {
		assistantIDPtr = &assistantID
	}
	page, err := s.GenerateAISummaryPage(userID, &model.AISummaryGenerateRequest{
		Title:       title,
		WorkbookIDs: workbookIDs,
		AssistantID: assistantIDPtr,
		Prompt:      prompt,
	})
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"ok":              true,
			"summary_page_id": page.ID,
			"title":           page.Title,
			"summary_url":     fmt.Sprintf("/ai/summaries?selected=%d", page.ID),
		},
		Summary: fmt.Sprintf("已创建 AI 汇总页面「%s」", page.Title),
	}, nil
}

func (s *AIService) toolUpdateSummaryPage(userID int64, args map[string]any) (*toolExecutionResult, error) {
	pageID, err := int64Arg(args, "summary_id")
	if err != nil {
		return nil, err
	}
	page, err := s.GetAISummaryPage(userID, pageID)
	if err != nil {
		return nil, err
	}
	req := &model.AISummaryUpdateRequest{}
	if title, _ := stringArgWithDefault(args, "title", ""); strings.TrimSpace(title) != "" {
		req.Title = &title
	}
	content := page.Content
	contentChanged := false
	if headline, _ := stringArgWithDefault(args, "headline", ""); strings.TrimSpace(headline) != "" {
		content.Headline = headline
		contentChanged = true
	}
	if overview, _ := stringArgWithDefault(args, "overview", ""); strings.TrimSpace(overview) != "" {
		content.Overview = overview
		contentChanged = true
	}
	if raw, ok := args["metrics"]; ok {
		encoded, err := json.Marshal(raw)
		if err != nil {
			return nil, fmt.Errorf("metrics 参数错误: %w", err)
		}
		if err := json.Unmarshal(encoded, &content.Metrics); err != nil {
			return nil, fmt.Errorf("metrics 参数错误: %w", err)
		}
		contentChanged = true
	}
	if raw, ok := args["sections"]; ok {
		encoded, err := json.Marshal(raw)
		if err != nil {
			return nil, fmt.Errorf("sections 参数错误: %w", err)
		}
		if err := json.Unmarshal(encoded, &content.Sections); err != nil {
			return nil, fmt.Errorf("sections 参数错误: %w", err)
		}
		contentChanged = true
	}
	if contentChanged {
		req.Content = &content
	}
	if req.Title == nil && req.Content == nil {
		return nil, fmt.Errorf("没有提供需要修改的汇总内容")
	}
	updated, err := s.UpdateAISummaryPage(userID, pageID, req)
	if err != nil {
		return nil, err
	}
	return &toolExecutionResult{
		Data: map[string]any{
			"ok":              true,
			"summary_page_id": updated.ID,
			"title":           updated.Title,
			"summary_url":     fmt.Sprintf("/ai/summaries?selected=%d", updated.ID),
		},
		Summary: fmt.Sprintf("已更新 AI 汇总页面「%s」", updated.Title),
	}, nil
}

func (s *AIService) buildUserContextSnapshot(userID int64, limit int) (map[string]any, error) {
	workbooks, _, err := s.sheetService.ListWorkbooks(userID, 1, limit)
	if err != nil {
		return nil, err
	}

	items := make([]map[string]any, 0, len(workbooks))
	for _, workbook := range workbooks {
		detail, err := s.sheetService.GetWorkbook(workbook.ID, userID)
		if err != nil {
			continue
		}

		sheets := make([]map[string]any, 0, len(detail.Sheets))
		for _, sheet := range detail.Sheets {
			columns, _ := parseSheetColumns(sheet.Columns)
			sheets = append(sheets, map[string]any{
				"sheet_id":   sheet.ID,
				"sheet_name": sheet.Name,
				"columns":    columns,
			})
		}

		items = append(items, map[string]any{
			"workbook_id":   detail.ID,
			"workbook_name": detail.Name,
			"owner_name":    detail.OwnerName,
			"sheets":        sheets,
		})
	}

	return map[string]any{"workbooks": items}, nil
}

func (s *AIService) ensureSheetViewAccess(userID, sheetID int64) error {
	matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return err
	}
	if !matrix.Sheet.CanView {
		return fmt.Errorf("sheet view permission denied")
	}
	return nil
}

func (s *AIService) ensureSheetExportAccess(userID, sheetID int64) error {
	matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return err
	}
	if !matrix.Sheet.CanExport {
		return fmt.Errorf("%w: 当前账号没有导出这个工作表的权限", ErrSheetExportDenied)
	}
	return nil
}

func (s *AIService) validateCellWriteAccess(userID, sheetID int64, row int, columnKey string) error {
	allowed, err := s.permService.CheckCellPermission(sheetID, userID, columnKey, row, "write")
	if err != nil {
		return err
	}
	if !allowed {
		return fmt.Errorf("cell write permission denied")
	}

	protected, reason, err := s.sheetService.CheckProtection(sheetID, row, columnKey, userID)
	if err != nil {
		return err
	}
	if protected {
		return fmt.Errorf(reason)
	}
	return nil
}

func (s *AIService) validateRowWriteAccess(userID, sheetID int64, row int) error {
	allowed, err := s.permService.CheckCellPermission(sheetID, userID, "", row, "write")
	if err != nil {
		return err
	}
	if !allowed {
		return fmt.Errorf("row write permission denied")
	}

	protected, reason, err := s.sheetService.CheckProtection(sheetID, row, "", userID)
	if err != nil {
		return err
	}
	if protected {
		return fmt.Errorf(reason)
	}
	return nil
}

func (s *AIService) executeSpreadsheetOperations(userID int64, operations []SpreadsheetOperation) ([]int64, error) {
	return s.executeSpreadsheetOperationsContext(context.Background(), userID, operations)
}

func (s *AIService) executeSpreadsheetOperationsContext(ctx context.Context, userID int64, operations []SpreadsheetOperation) ([]int64, error) {
	touchedSheets := make(map[int64]struct{})

	for index, operation := range operations {
		if err := ctx.Err(); err != nil {
			return sortedTouchedSheetIDs(touchedSheets), err
		}
		normalized, err := s.resolveSpreadsheetOperationForExecution(operation)
		if err != nil {
			return nil, fmt.Errorf("operation %d: %w", index+1, err)
		}
		if normalized.SheetID == 0 {
			return nil, fmt.Errorf("operation %d: sheet_id is required", index+1)
		}
		if err := s.validateSpreadsheetOperationAccess(userID, normalized); err != nil {
			return nil, fmt.Errorf("operation %d (%s): %w", index+1, normalized.Kind, err)
		}
		if err := s.applySpreadsheetOperation(userID, normalized); err != nil {
			return nil, fmt.Errorf("operation %d (%s): %w", index+1, normalized.Kind, err)
		}
		touchedSheets[normalized.SheetID] = struct{}{}
	}

	return sortedTouchedSheetIDs(touchedSheets), nil
}

func (s *AIService) validateSpreadsheetOperationAccess(userID int64, operation SpreadsheetOperation) error {
	switch operation.Kind {
	case "insert_row":
		targetPermissionRow := operation.Row
		if operation.Row > 0 {
			targetPermissionRow = operation.Row - 1
		}
		if err := s.validateRowWriteAccess(userID, operation.SheetID, targetPermissionRow); err != nil {
			return err
		}
		for key := range operation.RowValues {
			if err := s.validateCellWriteAccess(userID, operation.SheetID, operation.Row, key); err != nil {
				return err
			}
		}
		return nil
	case "delete_row":
		return s.validateRowWriteAccess(userID, operation.SheetID, operation.Row)
	case "insert_column":
		matrix, err := s.permService.GetPermissionMatrix(operation.SheetID, userID)
		if err != nil {
			return err
		}
		if !matrix.Sheet.CanEdit {
			return fmt.Errorf("sheet edit permission denied")
		}
	case "fill_formula":
		startRow := 0
		if operation.StartRow != nil {
			startRow = *operation.StartRow
		}
		endRow := startRow
		if operation.EndRow != nil {
			endRow = *operation.EndRow
		}
		for row := startRow; row <= endRow; row++ {
			if err := s.validateCellWriteAccess(userID, operation.SheetID, row, operation.ColumnKey); err != nil {
				return err
			}
		}
	default:
		return s.validateCellWriteAccess(userID, operation.SheetID, operation.Row, operation.ColumnKey)
	}

	return nil
}

func (s *AIService) resolveSpreadsheetOperationForExecution(operation SpreadsheetOperation) (SpreadsheetOperation, error) {
	operation = normalizeSpreadsheetOperation(operation)
	if operation.Kind == "" {
		return operation, fmt.Errorf("operation kind is required")
	}
	if operation.SheetID == 0 {
		return operation, nil
	}

	sheet, err := s.sheetRepo.GetSheet(operation.SheetID)
	if err != nil {
		return operation, err
	}
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return operation, err
	}
	if operation.Kind == "insert_column" {
		if !isSupportedColumnType(normalizeColumnType(firstNonEmpty(operation.ColumnType, "text"))) {
			return operation, fmt.Errorf("unsupported column type %q", operation.ColumnType)
		}
		operation.ColumnType = normalizeColumnType(firstNonEmpty(operation.ColumnType, "text"))
		if key, _ := resolveColumnReference(operation.ColumnKey, columns); key != "" {
			return operation, fmt.Errorf("column %q already exists", operation.ColumnKey)
		}
		if operation.FormulaTemplate != "" {
			if err := validateFormulaTemplateReferences(operation.FormulaTemplate, columns); err != nil {
				return operation, err
			}
		}
	} else if strings.TrimSpace(operation.ColumnKey) != "" || strings.TrimSpace(operation.ColumnName) != "" {
		reference := firstNonEmpty(strings.TrimSpace(operation.ColumnKey), strings.TrimSpace(operation.ColumnName))
		resolvedKey, resolvedName := resolveColumnReference(reference, columns)
		if resolvedKey == "" {
			return operation, fmt.Errorf("column %q does not exist", reference)
		}
		operation.ColumnKey = resolvedKey
		operation.ColumnName = resolvedName
	}
	if operation.Kind == "insert_row" {
		normalizedValues := make(map[string]interface{}, len(operation.RowValues))
		for reference, value := range operation.RowValues {
			resolvedKey, _ := resolveColumnReference(reference, columns)
			if resolvedKey == "" {
				return operation, fmt.Errorf("row_values column %q does not exist", reference)
			}
			normalizedValues[resolvedKey] = value
		}
		operation.RowValues = normalizedValues
	}
	if operation.Kind == "fill_formula" {
		if err := validateFormulaTemplateReferences(operation.FormulaTemplate, columns); err != nil {
			return operation, err
		}
	}

	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return operation, err
	}
	rowBase := getSheetRowBase(rows)
	rowCount := agentRowCount(rows) - rowBase

	adjust := func(value int) int {
		if rowCount == 0 {
			return value
		}
		if rowBase > 0 && value >= 0 {
			return value + rowBase
		}
		return value
	}

	switch operation.Kind {
	case "insert_row":
		if operation.Row < 0 {
			operation.Row = 0
		}
		if operation.Row > rowCount {
			operation.Row = rowCount
		}
		operation.Row = adjust(operation.Row)
	case "update_cell", "delete_row":
		operation.Row = adjust(operation.Row)
	case "fill_formula":
		if operation.StartRow != nil {
			value := adjust(*operation.StartRow)
			operation.StartRow = &value
		}
		if operation.EndRow != nil {
			value := adjust(*operation.EndRow)
			operation.EndRow = &value
		}
	}

	return operation, nil
}

type snapshotRow struct {
	RowIndex int
	Data     map[string]any
}

// extractRowsFromSnapshot reads row data from univerSheetData.cellData in the
// sheet config. This is needed because when users edit via the Univer.js UI,
// data is saved into the config snapshot rather than the rows table.
// Row 0 is the header row and is skipped. Column numeric indexes are mapped
// to column keys using the provided columns definition.
func extractRowsFromSnapshot(config json.RawMessage, columns []sheetColumnPayload) []snapshotRow {
	rows, _ := snapshotDataRows(config, columns)
	return rows
}

// snapshotDataRows reads the data rows of the Univer snapshot. ok reports
// whether the sheet has a snapshot at all: when it does, the editor renders
// only the snapshot, so it is the authoritative copy of the sheet's data and
// the legacy rows table must not be consulted.
func snapshotDataRows(config json.RawMessage, columns []sheetColumnPayload) ([]snapshotRow, bool) {
	if len(config) == 0 {
		return nil, false
	}

	var payload map[string]interface{}
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, false
	}

	sheetData, ok := payload["univerSheetData"].(map[string]interface{})
	if !ok || sheetData == nil {
		return nil, false
	}
	rawCellData, _ := sheetData["cellData"].(map[string]interface{})
	if len(columns) == 0 {
		return nil, true
	}

	// Build column index -> key mapping
	colIndexToKey := make(map[int]string, len(columns))
	for i, col := range columns {
		colIndexToKey[i] = col.Key
	}

	var rows []snapshotRow
	for rowKeyStr, rowValue := range rawCellData {
		rowIdx, err := strconv.Atoi(rowKeyStr)
		if err != nil || rowIdx == 0 {
			// skip header row (0) and non-numeric keys
			continue
		}
		rowMap, ok := rowValue.(map[string]interface{})
		if !ok {
			continue
		}
		data := make(map[string]any, len(rowMap))
		for colKeyStr, cellValue := range rowMap {
			colIdx, err := strconv.Atoi(colKeyStr)
			if err != nil {
				continue
			}
			colKey, ok := colIndexToKey[colIdx]
			if !ok {
				continue
			}
			// Extract the displayed value first and retain formulas that do not
			// have a cached value yet. Primitive cells are accepted for older data.
			cellMap, ok := cellValue.(map[string]interface{})
			if !ok {
				data[colKey] = cellValue
				continue
			}
			if value, exists := cellMap["v"]; exists && value != nil && value != "" {
				data[colKey] = value
				continue
			}
			if formula, exists := cellMap["f"].(string); exists && strings.TrimSpace(formula) != "" {
				formula = strings.TrimSpace(formula)
				if !strings.HasPrefix(formula, "=") {
					formula = "=" + formula
				}
				data[colKey] = formula
				continue
			}
			if text := richTextCellValue(cellMap["p"]); text != "" {
				data[colKey] = text
			}
		}
		if len(data) > 0 {
			rows = append(rows, snapshotRow{RowIndex: rowIdx, Data: data})
		}
	}

	// Sort by row index for consistent ordering
	sort.Slice(rows, func(i, j int) bool {
		return rows[i].RowIndex < rows[j].RowIndex
	})

	return rows, true
}

// richTextCellValue returns the plain text of a Univer rich text cell (`p`).
func richTextCellValue(raw any) string {
	document, _ := raw.(map[string]interface{})
	body, _ := document["body"].(map[string]interface{})
	stream, _ := body["dataStream"].(string)
	return strings.TrimRight(stream, "\r\n")
}

// loadAgentRows returns the sheet's data rows exactly as the editor shows
// them: from the Univer snapshot when the sheet has one, otherwise from the
// rows table. Row indexes are 0-based data rows. A snapshot row 0 that is
// blank is still returned (empty) so callers see a zero-based sheet.
func (s *AIService) loadAgentRows(sheet *model.Sheet) ([]model.Row, error) {
	columns, err := parseSheetColumns(sheet.Columns)
	if err != nil {
		return nil, err
	}
	snapshotRows, ok := snapshotDataRows(sheet.Config, columns)
	if !ok {
		return s.sheetRepo.GetRows(sheet.ID)
	}
	return snapshotRowsToModelRows(sheet.ID, snapshotRows), nil
}

func (s *AIService) loadAgentRowsByID(sheetID int64) (*model.Sheet, []model.Row, error) {
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.loadAgentRows(sheet)
	if err != nil {
		return nil, nil, err
	}
	return sheet, rows, nil
}

func snapshotRowsToModelRows(sheetID int64, snapshotRows []snapshotRow) []model.Row {
	result := make([]model.Row, 0, len(snapshotRows)+1)
	if len(snapshotRows) > 0 && snapshotRows[0].RowIndex > 1 {
		result = append(result, model.Row{SheetID: sheetID, RowIndex: 0, Data: json.RawMessage(`{}`)})
	}
	for _, row := range snapshotRows {
		encoded, err := json.Marshal(row.Data)
		if err != nil {
			continue
		}
		result = append(result, model.Row{SheetID: sheetID, RowIndex: row.RowIndex - 1, Data: encoded})
	}
	return result
}

// agentSheetRowCount counts data row slots without materialising cell values;
// write receipts only need the row domain, not the data.
func (s *AIService) agentSheetRowCount(sheet *model.Sheet) (int, error) {
	if count, ok := snapshotRowSlotCount(sheet.Config); ok {
		return count, nil
	}
	rows, err := s.sheetRepo.GetRows(sheet.ID)
	if err != nil {
		return 0, err
	}
	if err := ensureZeroBasedSheetRows(rows); err != nil {
		return 0, err
	}
	return agentRowCount(rows), nil
}

func snapshotRowSlotCount(config json.RawMessage) (int, bool) {
	var payload struct {
		Sheet *struct {
			CellData map[string]json.RawMessage `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if len(config) == 0 || json.Unmarshal(config, &payload) != nil || payload.Sheet == nil {
		return 0, false
	}
	count := 0
	for key, raw := range payload.Sheet.CellData {
		row, err := strconv.Atoi(key)
		if err != nil || row < 1 || row <= count {
			continue
		}
		if trimmed := bytes.TrimSpace(raw); len(trimmed) > 2 && !bytes.Equal(trimmed, []byte("null")) {
			count = row
		}
	}
	return count, true
}

// agentRowCount is the number of data row slots up to the last non-empty row.
func agentRowCount(rows []model.Row) int {
	count := 0
	for _, row := range rows {
		if row.RowIndex+1 > count {
			count = row.RowIndex + 1
		}
	}
	return count
}

func int64Arg(args map[string]any, key string) (int64, error) {
	value, ok := args[key]
	if !ok {
		return 0, fmt.Errorf("%s is required", key)
	}
	switch v := value.(type) {
	case float64:
		return int64(v), nil
	case int64:
		return v, nil
	case int:
		return int64(v), nil
	default:
		return 0, fmt.Errorf("%s must be an integer", key)
	}
}

func intArg(args map[string]any, key string) (int, error) {
	value, err := int64Arg(args, key)
	if err != nil {
		return 0, err
	}
	return int(value), nil
}

func intArgWithDefault(args map[string]any, key string, fallback int) (int, error) {
	if _, ok := args[key]; !ok {
		return fallback, nil
	}
	return intArg(args, key)
}

func intPtrArg(args map[string]any, key string) (*int, bool) {
	value, ok := args[key]
	if !ok {
		return nil, false
	}
	intValue, ok := value.(float64)
	if !ok {
		return nil, false
	}
	parsed := int(intValue)
	return &parsed, true
}

func stringArg(args map[string]any, key string) (string, error) {
	value, ok := args[key]
	if !ok {
		return "", fmt.Errorf("%s is required", key)
	}
	text, ok := value.(string)
	if !ok || strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("%s must be a non-empty string", key)
	}
	return strings.TrimSpace(text), nil
}

func stringArgWithDefault(args map[string]any, key, fallback string) (string, error) {
	value, ok := args[key]
	if !ok {
		return fallback, nil
	}
	text, ok := value.(string)
	if !ok {
		return "", fmt.Errorf("%s must be a string", key)
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return fallback, nil
	}
	return text, nil
}

func stringSliceArg(args map[string]any, key string) []string {
	value, ok := args[key]
	if !ok {
		return nil
	}
	if typedItems, ok := value.([]string); ok {
		result := make([]string, 0, len(typedItems))
		for _, item := range typedItems {
			if text := strings.TrimSpace(item); text != "" {
				result = append(result, text)
			}
		}
		return result
	}
	items, ok := value.([]any)
	if !ok {
		return nil
	}
	result := make([]string, 0, len(items))
	for _, item := range items {
		text, ok := item.(string)
		if ok && strings.TrimSpace(text) != "" {
			result = append(result, strings.TrimSpace(text))
		}
	}
	return result
}

func int64SliceArg(args map[string]any, key string) ([]int64, error) {
	items, ok := args[key].([]any)
	if !ok {
		return nil, fmt.Errorf("%s must be an array", key)
	}
	result := make([]int64, 0, len(items))
	for _, item := range items {
		number, ok := item.(float64)
		if !ok {
			return nil, fmt.Errorf("%s must contain integers", key)
		}
		result = append(result, int64(number))
	}
	return result, nil
}

func mapArg(args map[string]any, key string) map[string]any {
	value, ok := args[key]
	if !ok {
		return map[string]any{}
	}
	parsed, ok := value.(map[string]any)
	if !ok {
		return map[string]any{}
	}
	return parsed
}

// sheetCellFilter caches the per-user permission facts that decide whether a
// single cell may be read. Building it once per sheet avoids re-deriving the
// department set and protection rules for every cell of every row.
type sheetCellFilter struct {
	isAdmin       bool
	departmentSet map[int64]struct{}
	protections   protectionMaps
	matrix        *model.PermissionMatrix
}

func (s *AIService) buildSheetCellFilter(userID int64, sheet *model.Sheet) (sheetCellFilter, error) {
	return s.buildSheetCellFilterScoped(userID, sheet, s.permService.NewAccessScope())
}

func (s *AIService) buildSheetCellFilterScoped(userID int64, sheet *model.Sheet, scope *AccessScope) (sheetCellFilter, error) {
	matrix, err := scope.PermissionMatrix(sheet.ID, userID)
	if err != nil {
		return sheetCellFilter{}, err
	}
	isAdmin, err := scope.IsAdmin(userID)
	if err != nil {
		return sheetCellFilter{}, err
	}
	_, protections, _, err := parseSheetConfigProtection(sheet.Config)
	if err != nil {
		return sheetCellFilter{}, err
	}
	departmentIDs, err := scope.DepartmentIDs(userID)
	if err != nil {
		return sheetCellFilter{}, err
	}
	return sheetCellFilter{
		isAdmin:       isAdmin,
		departmentSet: int64Set(departmentIDs),
		protections:   protections,
		matrix:        matrix,
	}, nil
}

// visibleRowData drops every cell the account may not read, so callers can only
// ever observe data the employee is allowed to see.
func (s *AIService) visibleRowData(userID, sheetID int64, rowIndex int, data map[string]interface{}, filter sheetCellFilter) (map[string]interface{}, error) {
	filtered := make(map[string]interface{}, len(data))
	for key, value := range data {
		// The matrix is resolved once per sheet/request, not once per cell.
		// CheckCellPermission would repeat role/sheet/workbook database queries.
		if permissionMatrixAllowsCell(filter.matrix, key, rowIndex, "read") &&
			!protectionHidesCell(filter.protections, rowIndex, key, userID, filter.isAdmin, filter.departmentSet) {
			// A formula without a cached result is read as its text; when the
			// formula is hidden from this user the editor shows an empty cell
			// (stripCellFormula), so the agent must not see the text either.
			if text, ok := value.(string); ok && strings.HasPrefix(text, "=") &&
				protectionHidesFormula(filter.protections, rowIndex, key, userID, filter.isAdmin, filter.departmentSet) {
				value = ""
			}
			filtered[key] = value
		}
	}
	return filtered, nil
}

func (s *AIService) buildVisiblePreviewRows(userID int64, sheet *model.Sheet, columns []sheetColumnPayload, rows []model.Row) ([]aiPreviewRow, error) {
	previewRows := buildAIPreviewRows(sheet, columns, rows)
	filter, err := s.buildSheetCellFilter(userID, sheet)
	if err != nil {
		return nil, err
	}
	result := make([]aiPreviewRow, 0, len(previewRows))
	for _, row := range previewRows {
		filtered, err := s.visibleRowData(userID, sheet.ID, row.Row, row.Data, filter)
		if err != nil {
			return nil, err
		}
		row.Data = filtered
		result = append(result, row)
	}
	return result, nil
}

// rowDataMayContainKeywords is a cheap pre-test that reports whether a row could
// possibly match. Permission filtering only ever removes cells, so a row that
// fails this test cannot match once filtered either, and callers can skip the
// per-cell permission work entirely. It must never reject a matching row.
func rowDataMayContainKeywords(data map[string]interface{}, keywords []string, mode string) bool {
	if len(data) == 0 {
		return false
	}
	needles := make([]string, 0, len(keywords))
	for _, keyword := range keywords {
		if needle := strings.ToLower(strings.TrimSpace(keyword)); needle != "" {
			needles = append(needles, needle)
		}
	}
	if len(needles) == 0 {
		return false
	}
	if normalizeSearchMode(mode) == "all" {
		for _, needle := range needles {
			if !rowDataContainsNeedle(data, needle) {
				return false
			}
		}
		return true
	}
	for _, needle := range needles {
		if rowDataContainsNeedle(data, needle) {
			return true
		}
	}
	return false
}

// Numbers must be searchable as shown in a sheet, not Go's scientific
// notation. SQL JSON numbers also keep long identifiers exact via UseNumber.
func searchCellText(value any) string {
	switch value := value.(type) {
	case json.Number:
		return value.String()
	case float64:
		return strconv.FormatFloat(value, 'f', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(value), 'f', -1, 32)
	default:
		return fmt.Sprintf("%v", value)
	}
}

func rowDataContainsNeedle(data map[string]interface{}, needle string) bool {
	for _, value := range data {
		if value == nil {
			continue
		}
		// Mirrors collectRowKeywordMatches, which compares the rendered cell value.
		if strings.Contains(strings.ToLower(strings.TrimSpace(searchCellText(value))), needle) {
			return true
		}
	}
	return false
}

// criteriaMayMatchRow is the cheap superset test for criteria lookups. Every
// criterion must match its own column for the row to count as a hit, so a row
// whose text does not even contain an expected value cannot match and can skip
// the per-cell permission pass.
func criteriaMayMatchRow(data map[string]interface{}, criteria map[string]any) bool {
	if len(data) == 0 || len(criteria) == 0 {
		return false
	}
	for _, expected := range criteria {
		needle := strings.ToLower(strings.TrimSpace(searchCellText(expected)))
		if needle == "" {
			// collectCriteriaMatches rejects empty expectations outright.
			return false
		}
		if !rowDataContainsNeedle(data, needle) {
			return false
		}
	}
	return true
}

func normalizeSearchKeywords(items []string) []string {
	result := make([]string, 0, len(items))
	seen := make(map[string]struct{}, len(items))
	for _, item := range items {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func normalizeSearchMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "all":
		return "all"
	default:
		return "any"
	}
}

func normalizeLookupMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case "exact":
		return "exact"
	default:
		return "contains"
	}
}

func collectRowKeywordMatches(data map[string]interface{}, columns []sheetColumnPayload, keywords []string, mode string) []map[string]any {
	if len(keywords) == 0 || len(data) == 0 {
		return nil
	}
	columnMeta := make(map[string]sheetColumnPayload, len(columns))
	for _, column := range columns {
		columnMeta[column.Key] = column
	}
	matches := make([]map[string]any, 0)
	matchedKeywords := make(map[string]struct{}, len(keywords))
	for key, value := range data {
		text := strings.ToLower(strings.TrimSpace(searchCellText(value)))
		if text == "" {
			continue
		}
		column := columnMeta[key]
		for _, keyword := range keywords {
			needle := strings.ToLower(strings.TrimSpace(keyword))
			if needle == "" || !strings.Contains(text, needle) {
				continue
			}
			matchedKeywords[needle] = struct{}{}
			matches = append(matches, map[string]any{
				"keyword":     keyword,
				"column_key":  key,
				"column_name": firstNonEmpty(column.Name, key),
				"value":       value,
			})
		}
	}
	if normalizeSearchMode(mode) == "all" {
		for _, keyword := range keywords {
			if _, ok := matchedKeywords[strings.ToLower(strings.TrimSpace(keyword))]; !ok {
				return nil
			}
		}
	}
	if len(matches) == 0 {
		return nil
	}
	return matches
}

func collectCriteriaMatches(data map[string]interface{}, columns []sheetColumnPayload, criteria map[string]any, matchMode string) []map[string]any {
	if len(criteria) == 0 || len(data) == 0 {
		return nil
	}
	mode := normalizeLookupMode(matchMode)
	matches := make([]map[string]any, 0, len(criteria))
	for rawKey, expected := range criteria {
		columnKey, columnName := resolveColumnReference(rawKey, columns)
		if columnKey == "" {
			return nil
		}
		actual, ok := data[columnKey]
		if !ok {
			return nil
		}
		actualText := strings.ToLower(strings.TrimSpace(searchCellText(actual)))
		expectedText := strings.ToLower(strings.TrimSpace(searchCellText(expected)))
		if actualText == "" || expectedText == "" {
			return nil
		}
		matched := actualText == expectedText
		if mode == "contains" {
			matched = strings.Contains(actualText, expectedText)
		}
		if !matched {
			return nil
		}
		matches = append(matches, map[string]any{
			"column_key":  columnKey,
			"column_name": firstNonEmpty(columnName, columnKey),
			"expected":    expected,
			"value":       actual,
		})
	}
	return matches
}

func resolveColumnReference(reference string, columns []sheetColumnPayload) (string, string) {
	normalized := strings.ToLower(strings.TrimSpace(reference))
	for _, column := range columns {
		if strings.ToLower(strings.TrimSpace(column.Key)) == normalized || strings.ToLower(strings.TrimSpace(column.Name)) == normalized {
			return column.Key, column.Name
		}
	}
	return "", ""
}

func filterRowDataByColumns(data map[string]interface{}, columns []sheetColumnPayload, requested []string) map[string]any {
	if len(requested) == 0 {
		result := make(map[string]any, len(data))
		for key, value := range data {
			result[key] = value
		}
		return result
	}
	result := make(map[string]any, len(requested))
	for _, item := range requested {
		columnKey, _ := resolveColumnReference(item, columns)
		if columnKey == "" {
			columnKey = strings.TrimSpace(item)
		}
		if value, ok := data[columnKey]; ok {
			result[columnKey] = value
		}
	}
	return result
}

func toFloat64(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case int32:
		return float64(v), true
	case json.Number:
		parsed, err := v.Float64()
		return parsed, err == nil
	case string:
		replacer := strings.NewReplacer(",", "", " ", "", "?", "", "?", "", "$", "")
		parsed, err := strconv.ParseFloat(replacer.Replace(strings.TrimSpace(v)), 64)
		return parsed, err == nil
	default:
		return 0, false
	}
}

func sumFloat64(values []float64) float64 {
	total := 0.0
	for _, value := range values {
		total += value
	}
	return total
}

func minFloat64(values []float64) any {
	if len(values) == 0 {
		return nil
	}
	minimum := values[0]
	for _, value := range values[1:] {
		if value < minimum {
			minimum = value
		}
	}
	return minimum
}

func maxFloat64(values []float64) any {
	if len(values) == 0 {
		return nil
	}
	maximum := values[0]
	for _, value := range values[1:] {
		if value > maximum {
			maximum = value
		}
	}
	return maximum
}

func evaluateMathExpression(expression string) (float64, error) {
	parsed, err := parser.ParseExpr(strings.TrimSpace(expression))
	if err != nil {
		return 0, fmt.Errorf("invalid expression: %w", err)
	}
	return evalMathAST(parsed)
}

func evalMathAST(expr ast.Expr) (float64, error) {
	switch node := expr.(type) {
	case *ast.BasicLit:
		if node.Kind != token.INT && node.Kind != token.FLOAT {
			return 0, fmt.Errorf("unsupported literal")
		}
		return strconv.ParseFloat(node.Value, 64)
	case *ast.BinaryExpr:
		left, err := evalMathAST(node.X)
		if err != nil {
			return 0, err
		}
		right, err := evalMathAST(node.Y)
		if err != nil {
			return 0, err
		}
		switch node.Op {
		case token.ADD:
			return left + right, nil
		case token.SUB:
			return left - right, nil
		case token.MUL:
			return left * right, nil
		case token.QUO:
			if right == 0 {
				return 0, fmt.Errorf("division by zero")
			}
			return left / right, nil
		case token.REM:
			if right == 0 {
				return 0, fmt.Errorf("division by zero")
			}
			return math.Mod(left, right), nil
		default:
			return 0, fmt.Errorf("unsupported operator")
		}
	case *ast.UnaryExpr:
		value, err := evalMathAST(node.X)
		if err != nil {
			return 0, err
		}
		switch node.Op {
		case token.ADD:
			return value, nil
		case token.SUB:
			return -value, nil
		default:
			return 0, fmt.Errorf("unsupported unary operator")
		}
	case *ast.ParenExpr:
		return evalMathAST(node.X)
	default:
		return 0, fmt.Errorf("unsupported expression")
	}
}

func formatComputedNumber(value float64, scale int) string {
	if math.Abs(value-math.Round(value)) < 1e-9 {
		return strconv.FormatInt(int64(math.Round(value)), 10)
	}
	formatted := strconv.FormatFloat(value, 'f', scale, 64)
	formatted = strings.TrimRight(formatted, "0")
	formatted = strings.TrimRight(formatted, ".")
	return formatted
}

func toInt64(value any) (int64, bool) {
	switch v := value.(type) {
	case int64:
		return v, true
	case int:
		return int64(v), true
	case float64:
		return int64(v), true
	case float32:
		return int64(v), true
	case json.Number:
		parsed, err := v.Int64()
		return parsed, err == nil
	default:
		return 0, false
	}
}

func spreadsheetOperationsArg(args map[string]any, key string) ([]SpreadsheetOperation, error) {
	value, ok := args[key]
	if !ok {
		return nil, fmt.Errorf("%s is required", key)
	}
	items, ok := value.([]any)
	if !ok {
		return nil, fmt.Errorf("%s must be an array", key)
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("%s must contain at least one operation", key)
	}
	operations := make([]SpreadsheetOperation, 0, len(items))
	for index, item := range items {
		raw, ok := item.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("operations[%d] must be an object", index)
		}
		normalizedItems, err := normalizeRawSpreadsheetOperations(raw)
		if err != nil {
			return nil, fmt.Errorf("operations[%d]: %w", index, err)
		}
		operations = append(operations, normalizedItems...)
	}
	return operations, nil
}

func normalizeRawSpreadsheetOperations(raw map[string]any) ([]SpreadsheetOperation, error) {
	rawKind := firstStringValue(raw, "kind", "type", "action", "operation")
	kind := normalizeSpreadsheetOperationKind(rawKind)
	rowValues := firstMapValue(raw, "row_values", "rowValues", "values", "data", "changes")
	if kind == "" {
		kind = normalizeSpreadsheetOperationKind(inferSpreadsheetOperationKind(raw))
	}
	columnReference := firstStringValue(raw, "column_key", "columnKey", "key", "column", "column_name", "columnName")
	if len(rowValues) > 0 && columnReference == "" && (kind == "update_cell" || kind == "update_row" || kind == "set_row" || kind == "upsert_row" || kind == "batch_update") {
		row, hasRow := firstIntValue(raw, "row", "row_index", "rowIndex")
		if !hasRow || row < 0 {
			return nil, fmt.Errorf("整行更新需要 row（0-based 数据行索引）")
		}
		sheetID := firstPositiveInt64Value(raw, "sheet_id", "sheetId")
		if sheetID == 0 {
			return nil, fmt.Errorf("sheet_id is required")
		}
		keys := make([]string, 0, len(rowValues))
		for key := range rowValues {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		operations := make([]SpreadsheetOperation, 0, len(keys))
		for _, key := range keys {
			operations = append(operations, SpreadsheetOperation{
				Kind:      "update_cell",
				SheetID:   sheetID,
				Row:       row,
				ColumnKey: key,
				Value:     rowValues[key],
			})
		}
		return operations, nil
	}
	operation, err := normalizeRawSpreadsheetOperation(raw)
	if err != nil {
		return nil, err
	}
	return []SpreadsheetOperation{operation}, nil
}

func normalizeAgentSheetColumns(value any) ([]sheetColumnPayload, error) {
	items, ok := value.([]any)
	if !ok {
		return nil, fmt.Errorf("columns 必须是数组")
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("columns 至少需要一列")
	}
	columns := make([]sheetColumnPayload, 0, len(items))
	seenKeys := make(map[string]struct{}, len(items))
	seenNames := make(map[string]struct{}, len(items))
	for index, item := range items {
		raw, ok := item.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("columns[%d] 必须是对象", index)
		}
		key := firstStringValue(raw, "key", "column_key", "columnKey", "field", "field_key")
		name := firstStringValue(raw, "name", "column_name", "columnName", "label", "title")
		if key == "" {
			return nil, fmt.Errorf("columns[%d] 缺少 key；可使用 key 或 column_key", index)
		}
		if name == "" {
			return nil, fmt.Errorf("columns[%d] 缺少 name；可使用 name 或 column_name", index)
		}
		if len(key) > 128 || strings.ContainsAny(key, ":\r\n\t") {
			return nil, fmt.Errorf("columns[%d] 的 key %q 无效", index, key)
		}
		keyIdentity := strings.ToLower(key)
		nameIdentity := strings.ToLower(name)
		if _, exists := seenKeys[keyIdentity]; exists {
			return nil, fmt.Errorf("columns[%d] 的 key %q 重复", index, key)
		}
		if _, exists := seenNames[nameIdentity]; exists {
			return nil, fmt.Errorf("columns[%d] 的 name %q 重复", index, name)
		}
		seenKeys[keyIdentity] = struct{}{}
		seenNames[nameIdentity] = struct{}{}

		rawType := firstStringValue(raw, "type", "column_type", "columnType", "format", "data_type")
		options := firstColumnOptions(raw)
		columnType := normalizeColumnType(rawType)
		if !isSupportedColumnType(columnType) {
			if inferred := splitColumnOptions(rawType); len(inferred) > 1 {
				columnType = "select"
				if len(options) == 0 {
					options = inferred
				}
			}
		}
		if columnType == "" {
			if len(options) > 0 {
				columnType = "select"
			} else {
				columnType = "text"
			}
		}
		if !isSupportedColumnType(columnType) {
			return nil, fmt.Errorf("columns[%d] 的类型 %q 不受支持", index, rawType)
		}
		if columnType == "checkbox" && len(options) == 0 {
			options = []string{"是", "否"}
		}
		if len(options) > 0 && columnType != "checkbox" {
			columnType = "select"
		}
		optionColors, err := parseAgentOptionColors(raw["option_colors"])
		if err != nil {
			return nil, fmt.Errorf("columns[%d]: %w", index, err)
		}
		if len(optionColors) == 0 {
			optionColors, err = parseAgentOptionColors(raw["optionColors"])
			if err != nil {
				return nil, fmt.Errorf("columns[%d]: %w", index, err)
			}
		}

		width := float64(140)
		for _, widthKey := range []string{"width", "column_width", "columnWidth"} {
			if value, exists := raw[widthKey]; exists {
				if parsed, ok := toFloat64(value); ok && parsed >= 60 && parsed <= 600 {
					width = parsed
				}
				break
			}
		}
		required, _ := raw["required"].(bool)
		searchable, _ := raw["searchable"].(bool)
		validation, _ := raw["validation"].(map[string]any)
		currencyCode := firstStringValue(raw, "currencyCode", "currency_code")
		currencySource := firstStringValue(raw, "currencySource", "currency_source")
		columns = append(columns, sheetColumnPayload{
			Key:            key,
			Name:           name,
			Type:           columnType,
			Width:          width,
			Required:       required,
			Validation:     validation,
			Formula:        firstStringValue(raw, "formula", "formula_template", "formulaTemplate"),
			Options:        options,
			OptionColors:   optionColors,
			Searchable:     columnType == "select" && searchable,
			CurrencyCode:   strings.ToUpper(currencyCode),
			CurrencySource: currencySource,
		})
	}
	return columns, nil
}

func normalizeColumnType(value string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	switch normalized {
	case "", "auto", "自动":
		return ""
	case "text", "string", "文本", "字符串":
		return "text"
	case "number", "numeric", "integer", "decimal", "数字", "数值", "整数", "小数":
		return "number"
	case "currency", "money", "amount", "金额", "货币", "人民币":
		return "currency"
	case "date", "datetime", "日期", "时间", "日期时间":
		return "date"
	case "percentage", "percent", "百分比", "百分率":
		return "percentage"
	case "formula", "公式":
		return "formula"
	case "select", "dropdown", "enum", "下拉", "下拉选择", "选择", "枚举":
		return "select"
	case "checkbox", "check", "boolean", "bool", "复选框", "勾选", "是/否", "是否":
		return "checkbox"
	case "image", "图片", "图像":
		return "image"
	default:
		return normalized
	}
}

func isSupportedColumnType(value string) bool {
	switch value {
	case "text", "number", "currency", "date", "percentage", "formula", "select", "checkbox", "image":
		return true
	default:
		return false
	}
}

func firstColumnOptions(raw map[string]any) []string {
	for _, key := range []string{"options", "choices", "values", "enum", "allowed_values", "allowedValues"} {
		if options := splitColumnOptions(raw[key]); len(options) > 0 {
			return options
		}
	}
	if validation, ok := raw["validation"].(map[string]any); ok {
		for _, key := range []string{"options", "values", "enum", "allowed_values", "formula1"} {
			if options := splitColumnOptions(validation[key]); len(options) > 0 {
				return options
			}
		}
	}
	return nil
}

func splitColumnOptions(value any) []string {
	var candidates []string
	switch typed := value.(type) {
	case []any:
		for _, item := range typed {
			if text, ok := item.(string); ok {
				candidates = append(candidates, text)
			}
		}
	case []string:
		candidates = append(candidates, typed...)
	case string:
		text := strings.TrimSpace(typed)
		if strings.HasPrefix(text, "[") {
			var parsed []string
			if json.Unmarshal([]byte(text), &parsed) == nil {
				candidates = append(candidates, parsed...)
				break
			}
		}
		candidates = append(candidates, strings.FieldsFunc(text, func(value rune) bool {
			return value == ',' || value == '，' || value == ';' || value == '；' || value == '|' || value == '\n'
		})...)
	}
	result := make([]string, 0, len(candidates))
	seen := make(map[string]struct{}, len(candidates))
	for _, candidate := range candidates {
		trimmed := strings.TrimSpace(candidate)
		if trimmed == "" {
			continue
		}
		identity := strings.ToLower(trimmed)
		if _, exists := seen[identity]; exists {
			continue
		}
		seen[identity] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}

func validateFormulaTemplateReferences(template string, columns []sheetColumnPayload) error {
	// Validate every placeholder, not only arithmetic expressions. Otherwise
	// a typo like {{qunatity}} is persisted literally into hundreds of cells.
	for remaining := template; ; {
		start := strings.Index(remaining, "{{")
		if start < 0 {
			break
		}
		remaining = remaining[start+2:]
		end := strings.Index(remaining, "}}")
		if end < 0 {
			return fmt.Errorf("公式模板缺少 }}")
		}
		key := remaining[:end]
		if key != "row" && key != "data_row" {
			found := false
			for _, column := range columns {
				if column.Key == key {
					found = true
					break
				}
			}
			if !found {
				return fmt.Errorf("公式模板中的 {{%s}} 不是列 key；可用列：%s", key, describeColumnKeys(columns))
			}
		}
		remaining = remaining[end+2:]
	}
	check := func(leftIndex, rightIndex int, operator string) error {
		if leftIndex < 0 || leftIndex >= len(columns) || rightIndex < 0 || rightIndex >= len(columns) {
			return fmt.Errorf("公式中的列引用超出工作表字段范围，请使用 {{column_key}} 引用字段")
		}
		for _, index := range []int{leftIndex, rightIndex} {
			columnType := normalizeColumnType(columns[index].Type)
			if columnType != "number" && columnType != "currency" && columnType != "percentage" && columnType != "formula" {
				return fmt.Errorf("公式运算符 %s 引用了非数值列 %s（%s，类型 %s）；请改用正确字段的 {{column_key}} 模板", operator, spreadsheetColumnLetter(index), firstNonEmpty(columns[index].Name, columns[index].Key), columns[index].Type)
			}
		}
		return nil
	}

	for _, match := range formulaArithmeticReferencePattern.FindAllStringSubmatch(template, -1) {
		leftIndex := spreadsheetColumnIndex(match[1])
		rightIndex := spreadsheetColumnIndex(match[3])
		if err := check(leftIndex, rightIndex, match[2]); err != nil {
			return err
		}
	}
	for _, match := range formulaKeyArithmeticPattern.FindAllStringSubmatch(template, -1) {
		leftKey, _ := resolveColumnReference(match[1], columns)
		rightKey, _ := resolveColumnReference(match[3], columns)
		if leftKey == "" || rightKey == "" {
			return fmt.Errorf("公式引用了不存在的字段，请检查 {{%s}} 和 {{%s}}", match[1], match[3])
		}
		leftIndex, rightIndex := -1, -1
		for index, column := range columns {
			if column.Key == leftKey {
				leftIndex = index
			}
			if column.Key == rightKey {
				rightIndex = index
			}
		}
		if err := check(leftIndex, rightIndex, match[2]); err != nil {
			return err
		}
	}
	return nil
}

func spreadsheetColumnIndex(value string) int {
	index := 0
	for _, character := range strings.ToUpper(strings.TrimSpace(value)) {
		if character < 'A' || character > 'Z' {
			return -1
		}
		index = index*26 + int(character-'A'+1)
	}
	return index - 1
}

func normalizeRawSpreadsheetOperation(raw map[string]any) (SpreadsheetOperation, error) {
	kind := firstStringValue(raw, "kind", "type", "action", "operation")
	if strings.TrimSpace(kind) == "" {
		kind = inferSpreadsheetOperationKind(raw)
	}
	kind = normalizeSpreadsheetOperationKind(kind)
	validKinds := map[string]bool{
		"update_cell":   true,
		"insert_row":    true,
		"delete_row":    true,
		"insert_column": true,
		"fill_formula":  true,
	}
	if !validKinds[kind] {
		return SpreadsheetOperation{}, fmt.Errorf("unsupported or missing kind %q; supported kinds: update_cell, insert_row, delete_row, insert_column, fill_formula", kind)
	}

	encoded, err := json.Marshal(raw)
	if err != nil {
		return SpreadsheetOperation{}, fmt.Errorf("marshal operation: %w", err)
	}
	var operation SpreadsheetOperation
	if err := json.Unmarshal(encoded, &operation); err != nil {
		return SpreadsheetOperation{}, fmt.Errorf("parse operation: %w", err)
	}
	operation.Kind = kind
	if operation.SheetID == 0 {
		if value, ok := firstInt64Value(raw, "sheet_id", "sheetId"); ok {
			operation.SheetID = value
		}
	}
	if operation.SheetID <= 0 {
		return SpreadsheetOperation{}, fmt.Errorf("sheet_id is required")
	}
	if operation.ColumnKey == "" {
		operation.ColumnKey = firstStringValue(raw, "column_key", "columnKey", "key", "column")
	}
	if operation.ColumnName == "" {
		operation.ColumnName = firstStringValue(raw, "column_name", "columnName")
	}
	if operation.ColumnType == "" {
		operation.ColumnType = normalizeColumnType(firstStringValue(raw, "column_type", "columnType", "format"))
	}
	if operation.FormulaTemplate == "" {
		operation.FormulaTemplate = firstStringValue(raw, "formula_template", "formulaTemplate", "formula")
	}
	if operation.InsertAfterColumnKey == "" {
		operation.InsertAfterColumnKey = firstStringValue(raw, "insert_after_column_key", "insertAfterColumnKey", "after_column")
	}
	if len(operation.RowValues) == 0 {
		operation.RowValues = firstMapValue(raw, "row_values", "rowValues", "values", "data")
	}
	rowValue, hasRow := firstIntValue(raw, "row", "row_index", "rowIndex")
	if hasRow {
		operation.Row = rowValue
	}
	if value, ok := firstIntValue(raw, "start_row", "startRow"); ok {
		operation.StartRow = &value
	}
	if value, ok := firstIntValue(raw, "end_row", "endRow"); ok {
		operation.EndRow = &value
	}

	switch operation.Kind {
	case "update_cell":
		if strings.TrimSpace(operation.ColumnKey) == "" && strings.TrimSpace(operation.ColumnName) == "" {
			return SpreadsheetOperation{}, fmt.Errorf("update_cell requires column_key or column_name")
		}
		if !hasRow || operation.Row < 0 {
			return SpreadsheetOperation{}, fmt.Errorf("update_cell requires row（0-based 数据行索引）")
		}
		if value, ok := firstAnyValue(raw, "value", "new_value", "newValue", "cell_value", "cellValue"); ok {
			operation.Value = value
		} else {
			return SpreadsheetOperation{}, fmt.Errorf("update_cell requires value")
		}
	case "insert_row":
		if operation.Row < 0 {
			operation.Row = 0
		}
		if len(operation.RowValues) == 0 {
			return SpreadsheetOperation{}, fmt.Errorf("insert_row requires row_values")
		}
	case "delete_row":
		if !hasRow || operation.Row < 0 {
			return SpreadsheetOperation{}, fmt.Errorf("delete_row requires row（0-based 数据行索引）")
		}
	case "insert_column":
		if strings.TrimSpace(operation.ColumnKey) == "" || strings.TrimSpace(operation.ColumnName) == "" {
			return SpreadsheetOperation{}, fmt.Errorf("insert_column requires column_key and column_name")
		}
	case "fill_formula":
		if strings.TrimSpace(operation.ColumnKey) == "" || strings.TrimSpace(operation.FormulaTemplate) == "" {
			return SpreadsheetOperation{}, fmt.Errorf("fill_formula requires column_key and formula_template")
		}
	}
	return operation, nil
}

func inferSpreadsheetOperationKind(raw map[string]any) string {
	if len(firstMapValue(raw, "row_values", "rowValues")) > 0 {
		return "insert_row"
	}
	if len(firstMapValue(raw, "values", "data", "changes")) > 0 {
		if _, hasRow := firstIntValue(raw, "row", "row_index", "rowIndex"); hasRow {
			return "update_row"
		}
		return "insert_row"
	}
	if firstStringValue(raw, "formula_template", "formulaTemplate", "formula") != "" {
		return "fill_formula"
	}
	if firstStringValue(raw, "column_name", "columnName") != "" && firstStringValue(raw, "column_key", "columnKey", "key") != "" {
		return "insert_column"
	}
	if _, hasValue := raw["value"]; hasValue && firstStringValue(raw, "column_key", "columnKey", "key", "column") != "" {
		return "update_cell"
	}
	return ""
}

func firstStringValue(raw map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := raw[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func firstMapValue(raw map[string]any, keys ...string) map[string]interface{} {
	for _, key := range keys {
		if value, ok := raw[key].(map[string]any); ok && len(value) > 0 {
			return value
		}
	}
	return nil
}

func firstIntValue(raw map[string]any, keys ...string) (int, bool) {
	for _, key := range keys {
		if value, ok := raw[key]; ok {
			if parsed, ok := toInt64(value); ok {
				return int(parsed), true
			}
		}
	}
	return 0, false
}

func firstInt64Value(raw map[string]any, keys ...string) (int64, bool) {
	for _, key := range keys {
		if value, ok := raw[key]; ok {
			if parsed, ok := toInt64(value); ok {
				return parsed, true
			}
		}
	}
	return 0, false
}

func firstPositiveInt64Value(raw map[string]any, keys ...string) int64 {
	value, ok := firstInt64Value(raw, keys...)
	if !ok || value <= 0 {
		return 0
	}
	return value
}

func firstAnyValue(raw map[string]any, keys ...string) (any, bool) {
	for _, key := range keys {
		if value, ok := raw[key]; ok {
			return value, true
		}
	}
	return nil, false
}
