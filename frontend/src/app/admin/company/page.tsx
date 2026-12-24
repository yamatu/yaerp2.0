'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Coins,
  Database,
  FileText,
  Globe,
  Layers,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Ruler,
  Save,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react'
import { AdminShell } from '@/components/admin/AdminShell'
import { useConfirm, useToast } from '@/components/admin/feedback'
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  IconButton,
  LoadingState,
  Modal,
  Notice,
  SectionCard,
  SelectInput,
  StatusBadge,
  SwitchField,
  TextArea,
  TextInput,
  type DataColumn,
} from '@/components/admin/ui'
import {
  COMPANY_MODE_PRESETS,
  ERP_MODULE_REGISTRY,
  ERP_NAV_GROUP_META,
  getCompanyModePreset,
  getModuleMeta,
} from '@/components/platform/erpModuleRegistry'
import { usePlatform } from '@/components/platform/PlatformProvider'
import api from '@/lib/api'
import platformApi, { notifyPlatformConfigChanged } from '@/lib/erp/platformApi'
import type {
  CompanyMode,
  ErpBranch,
  ErpCompanyProfile,
  ErpCurrencyRate,
  ErpDepartmentNode,
  ErpModuleConfig,
  ErpTermsScope,
  ErpTermsTemplate,
  ErpTerritory,
  ErpUom,
  ErpUomConversion,
  SwitchErpModeResult,
} from '@/types/erpPlatform'

type CompanyTab = 'mode' | 'profile' | 'masters'
type MasterSubTab = 'uoms' | 'rates' | 'territories' | 'branches' | 'terms' | 'departments'

const MODULE_SUB_OPTIONS: Record<string, Array<{ key: string; label: string; hint: string }>> = {
  wms: [
    { key: 'allow_negative_stock', label: '允许负库存出库', hint: '默认关闭以防超卖与台账错位' },
    { key: 'enable_batch_serial', label: '启用批次号与序列号追踪', hint: '适用于效期商品与高价值设备' },
    { key: 'enable_landed_cost', label: '启用到岸成本分摊', hint: '支持海空运费、清关与关税资本化入库成本' },
  ],
  finance: [
    { key: 'enable_gl_reports', label: '启用总账凭证与三大财务报表', hint: '损益表、资产负债表、现金流量汇总与试算平衡' },
    { key: 'enable_budgets', label: '启用成本中心预算控制', hint: '按部门/项目设置月度与年度费用上限' },
    { key: 'enable_bank_reconcile', label: '启用银行流水自动对账', hint: '导入银行流水并与收付款单核销匹配' },
    { key: 'enable_dunning', label: '启用逾期应收催款与滞纳金', hint: '自动识别超期应收发票并生成催款单' },
  ],
  manufacturing: [
    { key: 'enable_subcontracting', label: '启用委外加工与原料倒冲', hint: '支持外协厂商虚拟仓发料与成品入库成本归集' },
    { key: 'enable_shopfloor_job_cards', label: '启用车间工序报工单', hint: '按工序计时报工并核算实际人工与工站费用' },
  ],
}

const TERMS_SCOPE_LABELS: Record<ErpTermsScope, string> = {
  selling: '销售 / 报价',
  buying: '采购订单',
  packing: '装箱 / 发货',
  invoice: '财务发票',
  general: '通用条款',
}

export default function AdminCompanyPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const { refresh: refreshPlatform } = usePlatform()

  const [activeTab, setActiveTab] = useState<CompanyTab>('mode')
  const [masterTab, setMasterTab] = useState<MasterSubTab>('uoms')
  const [highlightModule, setHighlightModule] = useState('')

  // Mode & Modules state
  const [company, setCompany] = useState<ErpCompanyProfile | null>(null)
  const [modules, setModules] = useState<ErpModuleConfig[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busyKey, setBusyKey] = useState('')

  // Mode switch preview modal
  const [modePreview, setModePreview] = useState<{
    targetMode: CompanyMode
    result: SwitchErpModeResult
  } | null>(null)
  const [expandedModuleConfigKey, setExpandedModuleConfigKey] = useState<string | null>(null)

  // Company profile draft
  const [profileDraft, setProfileDraft] = useState<ErpCompanyProfile | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const logoInputRef = useRef<HTMLInputElement | null>(null)

  // Setup masters state
  const [mastersLoading, setMastersLoading] = useState(false)
  const [uoms, setUoms] = useState<ErpUom[]>([])
  const [uomConversions, setUomConversions] = useState<ErpUomConversion[]>([])
  const [rates, setRates] = useState<ErpCurrencyRate[]>([])
  const [territories, setTerritories] = useState<ErpTerritory[]>([])
  const [branches, setBranches] = useState<ErpBranch[]>([])
  const [termsList, setTermsList] = useState<ErpTermsTemplate[]>([])
  const [departments, setDepartments] = useState<ErpDepartmentNode[]>([])

  // Quick-add forms for masters
  const [newUom, setNewUom] = useState({ code: '', name: '', category: 'quantity', must_be_whole_number: true })
  const [newConv, setNewConv] = useState({ from_uom: '', to_uom: '', factor: '12' })
  const [newRate, setNewRate] = useState({
    from_currency: 'USD',
    to_currency: 'CNY',
    rate: '7.25',
    effective_date: new Date().toISOString().slice(0, 10),
    for_buying: true,
    for_selling: true,
    notes: '',
  })
  const [newTerritory, setNewTerritory] = useState({ name: '', parent_id: '', is_group: false })
  const [newBranch, setNewBranch] = useState({ code: '', name: '', address: '', phone: '' })
  const [termsModal, setTermsModal] = useState<{
    id?: number
    title: string
    scope: ErpTermsScope
    content: string
    is_default: boolean
    enabled: boolean
  } | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const tab = params.get('tab')
    if (tab === 'profile' || tab === 'masters' || tab === 'mode') setActiveTab(tab)
    const hl = params.get('highlight')
    if (hl) setHighlightModule(hl)
  }, [])

  const loadCore = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [compRes, modRes] = await Promise.all([
        platformApi.getCompany(),
        platformApi.listModules(),
      ])
      if (compRes.code !== 0 || !compRes.data) {
        throw new Error(compRes.message || '加载企业配置失败')
      }
      setCompany(compRes.data)
      setProfileDraft({
        ...compRes.data,
        bank_info: compRes.data.bank_info || {},
      })
      if (modRes.code === 0 && Array.isArray(modRes.data)) {
        setModules(modRes.data)
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '加载企业配置失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCore()
  }, [loadCore])

  const loadMasters = useCallback(async (sub: MasterSubTab) => {
    setMastersLoading(true)
    try {
      if (sub === 'uoms') {
        const res = await platformApi.listUoms()
        if (res.code === 0 && res.data) {
          setUoms(res.data.uoms || [])
          setUomConversions(res.data.conversions || [])
        }
      } else if (sub === 'rates') {
        const res = await platformApi.listCurrencyRates()
        if (res.code === 0 && Array.isArray(res.data)) setRates(res.data)
      } else if (sub === 'territories') {
        const res = await platformApi.listTerritories()
        if (res.code === 0 && Array.isArray(res.data)) setTerritories(res.data)
      } else if (sub === 'branches') {
        const res = await platformApi.listBranches()
        if (res.code === 0 && Array.isArray(res.data)) setBranches(res.data)
      } else if (sub === 'terms') {
        const res = await platformApi.listTerms()
        if (res.code === 0 && Array.isArray(res.data)) setTermsList(res.data)
      } else if (sub === 'departments') {
        const res = await platformApi.listDepartments()
        if (res.code === 0 && Array.isArray(res.data)) setDepartments(res.data)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载基础主数据失败')
    } finally {
      setMastersLoading(false)
    }
  }, [toast])

  useEffect(() => {
    if (activeTab === 'masters') {
      void loadMasters(masterTab)
    }
  }, [activeTab, loadMasters, masterTab])

  const moduleMap = useMemo(() => {
    const map = new Map<string, ErpModuleConfig>()
    modules.forEach((m) => map.set(m.module_key, m))
    return map
  }, [modules])

  const enabledCount = useMemo(
    () => modules.filter((m) => m.enabled).length,
    [modules],
  )

  const currentMode: CompanyMode = (company?.company_mode as CompanyMode) || 'foreign_trade'

  /* ---------------- Mode Switch with Preview Modal ---------------- */

  const requestModePreview = async (targetMode: CompanyMode) => {
    if (targetMode === 'custom') {
      // Switching to custom preserves current module selections and puts mode into custom
      setBusyKey('mode-custom')
      try {
        const currentMap: Record<string, boolean> = {}
        modules.forEach((m) => {
          currentMap[m.module_key] = m.enabled
        })
        const res = await platformApi.switchMode({
          company_mode: 'custom',
          modules: currentMap,
          preview: false,
        })
        if (res.code !== 0 || !res.data) throw new Error(res.message || '切换失败')
        setModules(res.data.modules)
        setCompany((prev) => (prev ? { ...prev, company_mode: 'custom' } : prev))
        notifyPlatformConfigChanged()
        await refreshPlatform({ skipCache: true })
        toast.success('已切换为「自由组合（自定义）」模式，可在下方自由勾选任意模块')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '切换失败')
      } finally {
        setBusyKey('')
      }
      return
    }

    setBusyKey(`preview-${targetMode}`)
    try {
      const res = await platformApi.switchMode({ company_mode: targetMode, preview: true })
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '预演模式变更失败')
      }
      setModePreview({ targetMode, result: res.data })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '预演模式变更失败')
    } finally {
      setBusyKey('')
    }
  }

  const confirmSwitchMode = async () => {
    if (!modePreview) return
    setBusyKey('mode-commit')
    try {
      const res = await platformApi.switchMode({
        company_mode: modePreview.targetMode,
        preview: false,
      })
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '切换企业模式失败')
      }
      setModules(res.data.modules)
      setCompany((prev) =>
        prev ? { ...prev, company_mode: res.data!.company_mode } : prev,
      )
      setModePreview(null)
      notifyPlatformConfigChanged()
      await refreshPlatform({ skipCache: true })
      const preset = getCompanyModePreset(res.data.company_mode)
      toast.success(`已切换为「${preset.label}」模式，侧边栏与企业工作台已即时更新`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '切换企业模式失败')
    } finally {
      setBusyKey('')
    }
  }

  /* ---------------- Individual Module Toggle + Dependency Check ---------------- */

  const handleToggleModule = async (moduleKey: string, nextEnabled: boolean) => {
    const meta = getModuleMeta(moduleKey)
    if (!meta) return

    // Dependency guard when enabling (e.g. manufacturing requires wms)
    const extraEnable: string[] = []
    if (nextEnabled && meta.requires && meta.requires.length > 0) {
      for (const reqKey of meta.requires) {
        if (!moduleMap.get(reqKey)?.enabled) {
          extraEnable.push(reqKey)
        }
      }
      if (extraEnable.length > 0) {
        const reqLabels = extraEnable.map((k) => getModuleMeta(k)?.label || k).join('、')
        const ok = await confirm({
          title: `开启「${meta.label}」需要同步启用前置模块`,
          message: `「${meta.label}」依赖「${reqLabels}」。是否一并开启上述前置模块？`,
          confirmText: '联动开启',
        })
        if (!ok) return
      }
    }

    // Dependency guard when disabling (e.g. disabling wms while manufacturing is on)
    if (!nextEnabled) {
      const dependents = ERP_MODULE_REGISTRY.filter(
        (item) => item.requires?.includes(meta.module_key) && moduleMap.get(item.module_key)?.enabled,
      )
      if (dependents.length > 0) {
        const depLabels = dependents.map((d) => d.label).join('、')
        const ok = await confirm({
          title: `关闭「${meta.label}」将影响依赖模块`,
          consequences: [
            `已启用的模块「${depLabels}」依赖「${meta.label}」`,
            '关闭模块仅隐藏入口与菜单，历史数据永久保留，随时可恢复',
          ],
          confirmText: '确认关闭',
        })
        if (!ok) return
      }
    }

    setBusyKey(`mod-${moduleKey}`)
    try {
      for (const reqKey of extraEnable) {
        await platformApi.updateModule(reqKey, { enabled: true })
      }
      const res = await platformApi.updateModule(moduleKey, { enabled: nextEnabled })
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '更新模块状态失败')
      }
      await loadCore()
      notifyPlatformConfigChanged()
      await refreshPlatform({ skipCache: true })
      toast.success(
        nextEnabled
          ? `已开启「${meta.label}」${extraEnable.length > 0 ? '及前置依赖模块' : ''}`
          : `已隐藏关闭「${meta.label}」（历史数据完好保留）`,
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新模块状态失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleToggleSubConfig = async (moduleKey: string, subKey: string, val: boolean) => {
    const existing = moduleMap.get(moduleKey)
    if (!existing) return
    const nextConfig = { ...(existing.config_json || {}), [subKey]: val }
    setBusyKey(`sub-${moduleKey}-${subKey}`)
    try {
      const res = await platformApi.updateModule(moduleKey, { config_json: nextConfig })
      if (res.code !== 0 || !res.data) throw new Error(res.message || '更新功能子开关失败')
      setModules((prev) => prev.map((m) => (m.module_key === moduleKey ? res.data! : m)))
      notifyPlatformConfigChanged()
      toast.success('模块子选项已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新功能子开关失败')
    } finally {
      setBusyKey('')
    }
  }

  /* ---------------- Company Profile Save & Logo Upload ---------------- */

  const handleLogoUpload = async (file: File | null) => {
    if (!file || uploadingLogo || !profileDraft) return
    if (!file.type.startsWith('image/')) {
      toast.error('企业徽标必须使用图片文件')
      return
    }
    setUploadingLogo(true)
    try {
      const upRes = await api.upload(file)
      if (upRes.code !== 0 || !upRes.data?.id) {
        throw new Error(upRes.message || '上传图片失败')
      }
      setProfileDraft((prev) =>
        prev
          ? { ...prev, logo_attachment_id: upRes.data!.id, logo_url: upRes.data!.url }
          : prev,
      )
      toast.success('徽标已上传，点击「保存企业档案」生效')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传徽标失败')
    } finally {
      setUploadingLogo(false)
      if (logoInputRef.current) logoInputRef.current.value = ''
    }
  }

  const handleSaveProfile = async () => {
    if (!profileDraft || savingProfile) return
    if (!profileDraft.company_name.trim()) {
      toast.error('请填写企业中文全称')
      return
    }
    setSavingProfile(true)
    try {
      const res = await platformApi.updateCompany({
        company_name: profileDraft.company_name.trim(),
        company_name_en: profileDraft.company_name_en.trim(),
        abbr: profileDraft.abbr.trim().toUpperCase(),
        tax_id: profileDraft.tax_id.trim(),
        legal_representative: profileDraft.legal_representative.trim(),
        default_currency: profileDraft.default_currency,
        default_tax_rate: Number(profileDraft.default_tax_rate) || 0,
        fiscal_year_name: profileDraft.fiscal_year_name.trim(),
        fiscal_year_start_md: profileDraft.fiscal_year_start_md.trim(),
        settlement_start_day: Number(profileDraft.settlement_start_day) || 1,
        valuation_method: profileDraft.valuation_method,
        credit_limit_policy: profileDraft.credit_limit_policy,
        default_incoterm: profileDraft.default_incoterm.trim(),
        default_home_route: profileDraft.default_home_route,
        logo_attachment_id: profileDraft.logo_attachment_id ?? null,
        phone: profileDraft.phone.trim(),
        email: profileDraft.email.trim(),
        website: profileDraft.website.trim(),
        address_cn: profileDraft.address_cn.trim(),
        address_en: profileDraft.address_en.trim(),
        bank_info: profileDraft.bank_info,
        letter_head_html: profileDraft.letter_head_html,
      })
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '保存企业档案失败')
      }
      setCompany(res.data)
      setProfileDraft(res.data)
      notifyPlatformConfigChanged()
      await refreshPlatform({ skipCache: true })
      toast.success('企业档案已保存，并已同步至外贸 PI 抬头与打印中心')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存企业档案失败')
    } finally {
      setSavingProfile(false)
    }
  }

  /* ---------------- Setup Masters Handlers ---------------- */

  const handleAddUom = async () => {
    if (!newUom.code.trim() || !newUom.name.trim()) {
      toast.error('请填写单位代码和中文名称')
      return
    }
    setBusyKey('add-uom')
    try {
      const res = await platformApi.createUom({
        code: newUom.code.trim().toUpperCase(),
        name: newUom.name.trim(),
        category: newUom.category,
        must_be_whole_number: newUom.must_be_whole_number,
        enabled: true,
      })
      if (res.code !== 0) throw new Error(res.message || '添加单位失败')
      setNewUom({ code: '', name: '', category: 'quantity', must_be_whole_number: true })
      toast.success('计量单位已添加')
      await loadMasters('uoms')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '添加单位失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleAddConversion = async () => {
    const factor = Number(newConv.factor)
    if (!newConv.from_uom || !newConv.to_uom || !Number.isFinite(factor) || factor <= 0) {
      toast.error('请选择源单位、目标单位并输入大于 0 的换算系数')
      return
    }
    setBusyKey('add-conv')
    try {
      const res = await platformApi.upsertUomConversion({
        from_uom: newConv.from_uom,
        to_uom: newConv.to_uom,
        factor,
      })
      if (res.code !== 0) throw new Error(res.message || '保存单位换算失败')
      toast.success('单位换算规则已保存')
      await loadMasters('uoms')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存单位换算失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleAddRate = async () => {
    const rate = Number(newRate.rate)
    if (!newRate.from_currency.trim() || !Number.isFinite(rate) || rate <= 0) {
      toast.error('请填写币种和有效汇率')
      return
    }
    setBusyKey('add-rate')
    try {
      const res = await platformApi.createCurrencyRate({
        from_currency: newRate.from_currency.trim().toUpperCase(),
        to_currency: newRate.to_currency.trim().toUpperCase() || 'CNY',
        rate,
        effective_date: newRate.effective_date,
        for_buying: newRate.for_buying,
        for_selling: newRate.for_selling,
        notes: newRate.notes.trim(),
      })
      if (res.code !== 0) throw new Error(res.message || '添加汇率失败')
      setNewRate((prev) => ({ ...prev, notes: '' }))
      toast.success('汇率记录已保存')
      await loadMasters('rates')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '添加汇率失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleAddTerritory = async () => {
    if (!newTerritory.name.trim()) {
      toast.error('请填写销售区域名称')
      return
    }
    setBusyKey('add-territory')
    try {
      const res = await platformApi.createTerritory({
        name: newTerritory.name.trim(),
        parent_id: newTerritory.parent_id ? Number(newTerritory.parent_id) : null,
        is_group: newTerritory.is_group,
      })
      if (res.code !== 0) throw new Error(res.message || '创建区域失败')
      setNewTerritory({ name: '', parent_id: '', is_group: false })
      toast.success('销售区域已创建')
      await loadMasters('territories')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建区域失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleAddBranch = async () => {
    if (!newBranch.code.trim() || !newBranch.name.trim()) {
      toast.error('请填写分支机构编码和名称')
      return
    }
    setBusyKey('add-branch')
    try {
      const res = await platformApi.createBranch({
        code: newBranch.code.trim().toUpperCase(),
        name: newBranch.name.trim(),
        address: newBranch.address.trim(),
        phone: newBranch.phone.trim(),
        enabled: true,
      })
      if (res.code !== 0) throw new Error(res.message || '创建分支机构失败')
      setNewBranch({ code: '', name: '', address: '', phone: '' })
      toast.success('分支机构已创建')
      await loadMasters('branches')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建分支机构失败')
    } finally {
      setBusyKey('')
    }
  }

  const handleSaveTerms = async () => {
    if (!termsModal) return
    if (!termsModal.title.trim()) {
      toast.error('请填写条款标题')
      return
    }
    setBusyKey('save-terms')
    try {
      const res = termsModal.id
        ? await platformApi.updateTerms(termsModal.id, {
            title: termsModal.title.trim(),
            scope: termsModal.scope,
            content: termsModal.content,
            is_default: termsModal.is_default,
            enabled: termsModal.enabled,
          })
        : await platformApi.createTerms({
            title: termsModal.title.trim(),
            scope: termsModal.scope,
            content: termsModal.content,
            is_default: termsModal.is_default,
            enabled: termsModal.enabled,
          })
      if (res.code !== 0) throw new Error(res.message || '保存条款模板失败')
      setTermsModal(null)
      toast.success('条款模板已保存')
      await loadMasters('terms')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存条款模板失败')
    } finally {
      setBusyKey('')
    }
  }

  const rateColumns: Array<DataColumn<ErpCurrencyRate>> = [
    {
      key: 'pair',
      header: '币种对',
      mobile: 'title',
      render: (row) => (
        <span className="font-mono font-semibold text-slate-900">
          {row.from_currency} → {row.to_currency}
        </span>
      ),
    },
    {
      key: 'rate',
      header: '牌价汇率',
      render: (row) => <span className="font-mono font-semibold tabular-nums text-[#2F567E]">{row.rate}</span>,
    },
    {
      key: 'date',
      header: '生效日期',
      render: (row) => <span className="tabular-nums">{row.effective_date?.slice(0, 10) || '-'}</span>,
    },
    {
      key: 'scope',
      header: '适用范围',
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          {row.for_selling && <StatusBadge tone="sky">销售</StatusBadge>}
          {row.for_buying && <StatusBadge tone="emerald">采购</StatusBadge>}
        </div>
      ),
    },
    {
      key: 'notes',
      header: '备注',
      mobile: 'hidden',
      render: (row) => <span className="text-xs text-slate-500">{row.notes || '-'}</span>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">操作</span>,
      align: 'right',
      mobile: 'actions',
      render: (row) => (
        <IconButton
          icon={Trash2}
          label="删除汇率"
          variant="danger-outline"
          className="md:h-8 md:w-8"
          onClick={async () => {
            const ok = await confirm({ title: `删除汇率记录 ${row.from_currency}→${row.to_currency}？`, confirmText: '删除' })
            if (!ok) return
            const res = await platformApi.deleteCurrencyRate(row.id)
            if (res.code === 0) {
              toast.success('汇率记录已删除')
              await loadMasters('rates')
            } else {
              toast.error(res.message || '删除失败')
            }
          }}
        />
      ),
    },
  ]

  return (
    <AdminShell
      title="企业模式与模块中心"
      description="1 键切换 6 大企业经营模式、按需开启/隐藏 19 个业务模块、维护企业档案与全局基础主数据"
      actions={
        <Button icon={RefreshCw} onClick={() => void loadCore()} loading={loading}>
          刷新
        </Button>
      }
    >
      {/* Top 3-Tab Switcher */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:inline-flex sm:items-center sm:gap-1.5">
        {(
          [
            { id: 'mode' as const, label: '企业模式与模块开关', short: '模式与模块', icon: Layers },
            { id: 'profile' as const, label: '企业档案与打印抬头', short: '企业档案', icon: Building2 },
            { id: 'masters' as const, label: '基础主数据字典', short: '基础主数据', icon: Database },
          ]
        ).map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition sm:px-3.5 sm:text-sm ${
                active
                  ? 'bg-[#2F567E] text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className={`hidden h-4 w-4 shrink-0 sm:inline-block ${active ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate sm:hidden">{tab.short}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          )
        })}
      </div>

      {loadError && (
        <Notice
          tone="danger"
          action={
            <Button size="sm" icon={RefreshCw} onClick={() => void loadCore()}>
              重试
            </Button>
          }
        >
          {loadError}
        </Notice>
      )}

      {loading && !company ? (
        <LoadingState label="正在加载企业模式与配置..." />
      ) : activeTab === 'mode' ? (
        <div className="space-y-4">
          {/* 6 Visual Company Mode Preset Cards */}
          <SectionCard
            title="选择企业经营模式（1 键切换，即时生效）"
            description={`当前模式：${getCompanyModePreset(currentMode).label} · 已启用 ${enabledCount} / 19 个模块。关闭模块仅隐藏菜单与接口入口，数据库历史数据 100% 保留。`}
            icon={Layers}
            iconTone="sky"
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {COMPANY_MODE_PRESETS.map((preset) => {
                const Icon = preset.icon
                const active = currentMode === preset.mode
                const isBusy = busyKey === `preview-${preset.mode}` || busyKey === `mode-${preset.mode}`
                return (
                  <div
                    key={preset.mode}
                    className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                      active
                        ? 'border-[#2F567E] bg-[#2F567E]/[0.03] ring-1 ring-[#2F567E]/25'
                        : 'border-slate-200/90 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${preset.accentClass}`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <h3 className="text-sm font-bold text-slate-900">{preset.label}</h3>
                              {preset.badge && !active && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  {preset.badge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-medium text-slate-500">
                              {preset.tagline}
                            </div>
                          </div>
                        </div>
                        {active && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#2F567E] px-2 py-0.5 text-[10px] font-semibold text-white">
                            <Check className="h-3 w-3" />
                            当前生效
                          </span>
                        )}
                      </div>
                      <p className="mt-2.5 text-xs leading-5 text-slate-600">{preset.description}</p>
                      <div className="mt-3 flex flex-wrap gap-1">
                        {preset.mode === 'custom' ? (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                            按下方 19 模块开关自由组合
                          </span>
                        ) : (
                          preset.enabledModules.slice(0, 8).map((key) => {
                            const m = getModuleMeta(key)
                            return (
                              <span
                                key={key}
                                className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                              >
                                {m?.shortLabel || key}
                              </span>
                            )
                          })
                        )}
                        {preset.mode !== 'custom' && preset.enabledModules.length > 8 && (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                            +{preset.enabledModules.length - 8} 项
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-4 pt-2">
                      <Button
                        block
                        size="sm"
                        variant={active ? 'secondary' : 'primary'}
                        disabled={active}
                        loading={isBusy}
                        onClick={() => void requestModePreview(preset.mode)}
                      >
                        {active ? '当前正在使用此模式' : `切换至「${preset.label}」`}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          </SectionCard>

          {/* 19-Module Toggle Matrix */}
          <SectionCard
            title="全部 19 个模块热开关与细粒度功能子选项"
            description="单独开关任意模块将自动进入自定义组合并即时生效；有前置依赖的模块会主动提醒联动开启。"
            icon={SlidersHorizontal}
            iconTone="emerald"
          >
            <div className="space-y-5">
              {ERP_NAV_GROUP_META.map((group) => {
                const groupModules = ERP_MODULE_REGISTRY.filter((m) => m.group_id === group.id)
                if (groupModules.length === 0) return null
                return (
                  <div key={group.id}>
                    <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-600">
                      <span className={`h-2 w-2 rounded-full ${group.dotColor}`} />
                      <span>{group.label}</span>
                    </div>
                    <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                      {groupModules.map((meta) => {
                        const Icon = meta.icon
                        const cfg = moduleMap.get(meta.module_key)
                        const isEnabled = cfg ? cfg.enabled : false
                        const subOptions = MODULE_SUB_OPTIONS[meta.module_key]
                        const isExpanded = expandedModuleConfigKey === meta.module_key
                        const isHighlighted = highlightModule === meta.module_key
                        return (
                          <div
                            key={meta.module_key}
                            className={`rounded-xl border transition ${
                              isHighlighted
                                ? 'border-amber-400 bg-amber-50/40 ring-2 ring-amber-200'
                                : isEnabled
                                  ? 'border-slate-200/90 bg-white'
                                  : 'border-slate-200/70 bg-slate-50/60'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3 p-3.5">
                              <div className="flex min-w-0 items-start gap-2.5">
                                <span
                                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                                    isEnabled ? meta.tileClass : 'bg-slate-200/70 text-slate-400'
                                  }`}
                                >
                                  <Icon className="h-4 w-4" />
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm font-semibold text-slate-900">
                                      {meta.label}
                                    </span>
                                    {meta.requires && meta.requires.length > 0 && (
                                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                                        依赖 {meta.requires.map((r) => getModuleMeta(r)?.shortLabel || r).join('+')}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 text-xs leading-5 text-slate-500">
                                    {meta.description}
                                  </p>
                                </div>
                              </div>

                              <button
                                type="button"
                                role="switch"
                                aria-checked={isEnabled}
                                aria-label={`切换${meta.label}`}
                                disabled={busyKey === `mod-${meta.module_key}`}
                                onClick={() => void handleToggleModule(meta.module_key, !isEnabled)}
                                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:opacity-50 ${
                                  isEnabled ? 'bg-emerald-500' : 'bg-slate-300'
                                }`}
                              >
                                <span
                                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                                    isEnabled ? 'left-[22px]' : 'left-0.5'
                                  }`}
                                />
                              </button>
                            </div>

                            {subOptions && isEnabled && (
                              <div className="border-t border-slate-100 px-3.5 py-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedModuleConfigKey(isExpanded ? null : meta.module_key)
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2F567E] hover:underline"
                                >
                                  <Settings2 className="h-3 w-3" />
                                  {isExpanded ? '收起细粒度功能选项' : `配置功能子开关 (${subOptions.length})`}
                                </button>
                                {isExpanded && (
                                  <div className="mt-2 space-y-1.5">
                                    {subOptions.map((opt) => {
                                      const checked = Boolean(cfg?.config_json?.[opt.key])
                                      return (
                                        <label
                                          key={opt.key}
                                          className="flex cursor-pointer items-start justify-between gap-2 rounded-lg border border-slate-200/70 bg-slate-50/70 px-2.5 py-2 text-xs"
                                        >
                                          <span className="min-w-0">
                                            <span className="block font-medium text-slate-800">
                                              {opt.label}
                                            </span>
                                            <span className="block text-[11px] text-slate-500">
                                              {opt.hint}
                                            </span>
                                          </span>
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            disabled={busyKey === `sub-${meta.module_key}-${opt.key}`}
                                            onChange={(e) =>
                                              void handleToggleSubConfig(
                                                meta.module_key,
                                                opt.key,
                                                e.target.checked,
                                              )
                                            }
                                            className="mt-0.5 h-4 w-4 shrink-0 accent-[#2F567E]"
                                          />
                                        </label>
                                      )
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </SectionCard>
        </div>
      ) : activeTab === 'profile' && profileDraft ? (
        <div className="space-y-4">
          <SectionCard
            title="企业主体档案与业务默认策略"
            description="保存后将同步更新外贸形式发票（PI）抬头与全部 ERP 单据打印抬头。"
            icon={Building2}
            iconTone="sky"
            actions={
              <Button
                variant="primary"
                icon={Save}
                loading={savingProfile}
                onClick={() => void handleSaveProfile()}
              >
                保存企业档案
              </Button>
            }
          >
            <div className="space-y-5">
              {/* Logo & Identity */}
              <div className="flex flex-col gap-4 rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 sm:flex-row sm:items-center">
                <div className="flex h-16 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5">
                  {profileDraft.logo_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={profileDraft.logo_url}
                      alt={profileDraft.company_name}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs font-bold text-[#2F567E]">
                      {profileDraft.abbr || 'YA'}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-900">企业徽标（Logo）</div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    将显示在形式发票、装箱单、采购订单、应收发票与出库单打印抬头中，建议上传透明底 PNG。
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      icon={Camera}
                      loading={uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      {profileDraft.logo_url ? '更换徽标' : '上传徽标'}
                    </Button>
                    {profileDraft.logo_url && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setProfileDraft((p) =>
                            p ? { ...p, logo_attachment_id: null, logo_url: '' } : p,
                          )
                        }
                      >
                        移除
                      </Button>
                    )}
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleLogoUpload(e.target.files?.[0] || null)}
                  />
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                <Field label="企业中文全称" required>
                  <TextInput
                    value={profileDraft.company_name}
                    onChange={(e) => setProfileDraft({ ...profileDraft, company_name: e.target.value })}
                    placeholder="如：深圳雅尔普供应链科技有限公司"
                  />
                </Field>
                <Field label="企业英文全称" hint="外贸 PI 与英文单据抬头使用（选填）">
                  <TextInput
                    value={profileDraft.company_name_en}
                    onChange={(e) => setProfileDraft({ ...profileDraft, company_name_en: e.target.value })}
                    placeholder="选填，如：YaERP Supply Chain Co., Ltd."
                  />
                </Field>
                <Field label="公司简称代号 (ABBR)" hint="2-8 位大写字母，用于单号 {ABBR} 占位符">
                  <TextInput
                    value={profileDraft.abbr}
                    maxLength={8}
                    onChange={(e) => setProfileDraft({ ...profileDraft, abbr: e.target.value.toUpperCase() })}
                    placeholder="YA"
                  />
                </Field>
                <Field label="统一社会信用代码 / 税号">
                  <TextInput
                    value={profileDraft.tax_id}
                    onChange={(e) => setProfileDraft({ ...profileDraft, tax_id: e.target.value })}
                    placeholder="选填"
                  />
                </Field>
                <Field label="法定代表人">
                  <TextInput
                    value={profileDraft.legal_representative}
                    onChange={(e) =>
                      setProfileDraft({ ...profileDraft, legal_representative: e.target.value })
                    }
                    placeholder="选填"
                  />
                </Field>
                <Field label="企业联系电话">
                  <TextInput
                    value={profileDraft.phone}
                    onChange={(e) => setProfileDraft({ ...profileDraft, phone: e.target.value })}
                    placeholder="选填"
                  />
                </Field>
                <Field label="企业联系邮箱">
                  <TextInput
                    value={profileDraft.email}
                    onChange={(e) => setProfileDraft({ ...profileDraft, email: e.target.value })}
                    placeholder="选填"
                  />
                </Field>
                <Field label="官方网站">
                  <TextInput
                    value={profileDraft.website}
                    onChange={(e) => setProfileDraft({ ...profileDraft, website: e.target.value })}
                    placeholder="选填"
                  />
                </Field>
                <Field label="企业默认首页">
                  <SelectInput
                    value={profileDraft.default_home_route || '/'}
                    onChange={(e) =>
                      setProfileDraft({ ...profileDraft, default_home_route: e.target.value })
                    }
                  >
                    <option value="/">文档与工作簿（兼容老用户习惯）</option>
                    <option value="/erp">企业工作台（ERP 经营总览）</option>
                  </SelectInput>
                </Field>
                <Field label="中文办公 / 注册地址" className="md:col-span-2 lg:col-span-3">
                  <TextInput
                    value={profileDraft.address_cn}
                    onChange={(e) => setProfileDraft({ ...profileDraft, address_cn: e.target.value })}
                    placeholder="选填，将显示在单据打印抬头中"
                  />
                </Field>
                <Field label="英文地址（外贸单据用）" className="md:col-span-2 lg:col-span-3">
                  <TextInput
                    value={profileDraft.address_en}
                    onChange={(e) => setProfileDraft({ ...profileDraft, address_en: e.target.value })}
                    placeholder="选填"
                  />
                </Field>
              </div>

              {/* Financial & Business Defaults */}
              <div className="border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-xs font-semibold text-slate-700">财务、税务与业务默认策略</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="默认本位币">
                    <SelectInput
                      value={profileDraft.default_currency || 'CNY'}
                      onChange={(e) =>
                        setProfileDraft({ ...profileDraft, default_currency: e.target.value })
                      }
                    >
                      <option value="CNY">CNY 人民币</option>
                      <option value="USD">USD 美元</option>
                      <option value="EUR">EUR 欧元</option>
                      <option value="HKD">HKD 港币</option>
                    </SelectInput>
                  </Field>
                  <Field label="默认增值税率 (%)">
                    <TextInput
                      type="number"
                      step="0.01"
                      value={profileDraft.default_tax_rate}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          default_tax_rate: Number(e.target.value) || 0,
                        })
                      }
                    />
                  </Field>
                  <Field label="当前财年">
                    <TextInput
                      value={profileDraft.fiscal_year_name}
                      onChange={(e) =>
                        setProfileDraft({ ...profileDraft, fiscal_year_name: e.target.value })
                      }
                      placeholder="2026"
                    />
                  </Field>
                  <Field label="财年开始月日">
                    <TextInput
                      value={profileDraft.fiscal_year_start_md}
                      onChange={(e) =>
                        setProfileDraft({ ...profileDraft, fiscal_year_start_md: e.target.value })
                      }
                      placeholder="01-01"
                    />
                  </Field>
                  <Field label="月度结账日 (1-28)">
                    <TextInput
                      type="number"
                      min={1}
                      max={28}
                      value={profileDraft.settlement_start_day || 1}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          settlement_start_day: Math.min(28, Math.max(1, Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </Field>
                  <Field label="默认存货计价法">
                    <SelectInput
                      value={profileDraft.valuation_method || 'moving_average'}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          valuation_method: e.target.value as 'moving_average' | 'fifo',
                        })
                      }
                    >
                      <option value="moving_average">移动加权平均法</option>
                      <option value="fifo">先进先出法 (FIFO)</option>
                    </SelectInput>
                  </Field>
                  <Field label="客户超授信额度策略">
                    <SelectInput
                      value={profileDraft.credit_limit_policy || 'warn'}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          credit_limit_policy: e.target.value as 'warn' | 'approval' | 'block',
                        })
                      }
                    >
                      <option value="warn">仅提示预警（允许继续）</option>
                      <option value="approval">触发超授信特批审批流</option>
                      <option value="block">严格拦截禁止下单</option>
                    </SelectInput>
                  </Field>
                  <Field label="默认贸易条款">
                    <SelectInput
                      value={profileDraft.default_incoterm || 'FOB'}
                      onChange={(e) =>
                        setProfileDraft({ ...profileDraft, default_incoterm: e.target.value })
                      }
                    >
                      <option value="FOB">FOB 离岸价</option>
                      <option value="CIF">CIF 到岸价</option>
                      <option value="EXW">EXW 工厂交货</option>
                      <option value="DDP">DDP 完税后交货</option>
                      <option value="DAP">DAP 目的地交货</option>
                    </SelectInput>
                  </Field>
                </div>
              </div>

              {/* Bank Info (synced to trade PI) */}
              <div className="border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-xs font-semibold text-slate-700">
                  对公收款银行信息（自动同步至外贸 PI 与应收发票打印模板）
                </h3>
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  <Field label="收款户名">
                    <TextInput
                      value={profileDraft.bank_info?.account_name || ''}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          bank_info: { ...profileDraft.bank_info, account_name: e.target.value },
                        })
                      }
                      placeholder="选填"
                    />
                  </Field>
                  <Field label="开户银行名称">
                    <TextInput
                      value={profileDraft.bank_info?.bank_name || ''}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          bank_info: { ...profileDraft.bank_info, bank_name: e.target.value },
                        })
                      }
                      placeholder="选填"
                    />
                  </Field>
                  <Field label="银行账号">
                    <TextInput
                      value={profileDraft.bank_info?.account_number || ''}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          bank_info: { ...profileDraft.bank_info, account_number: e.target.value },
                        })
                      }
                      placeholder="选填"
                    />
                  </Field>
                  <Field label="SWIFT / BIC 国际代码">
                    <TextInput
                      value={profileDraft.bank_info?.swift_code || ''}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          bank_info: { ...profileDraft.bank_info, swift_code: e.target.value },
                        })
                      }
                      placeholder="选填"
                    />
                  </Field>
                  <Field label="开户行地址" className="md:col-span-2">
                    <TextInput
                      value={profileDraft.bank_info?.bank_address || ''}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          bank_info: { ...profileDraft.bank_info, bank_address: e.target.value },
                        })
                      }
                      placeholder="选填"
                    />
                  </Field>
                </div>
              </div>
            </div>
          </SectionCard>
        </div>
      ) : (
        /* Tab 3: Setup Masters */
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200/80 bg-white p-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {(
              [
                { id: 'uoms' as const, label: '计量单位与换算', icon: Ruler },
                { id: 'rates' as const, label: '汇率牌价', icon: Coins },
                { id: 'territories' as const, label: '销售区域', icon: Globe },
                { id: 'branches' as const, label: '分支机构', icon: MapPin },
                { id: 'terms' as const, label: '条款与条件模板', icon: FileText },
                { id: 'departments' as const, label: '组织部门树', icon: Users },
              ]
            ).map((sub) => {
              const Icon = sub.icon
              const active = masterTab === sub.id
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setMasterTab(sub.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                    active
                      ? 'bg-[#2F567E] text-white'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {sub.label}
                </button>
              )
            })}
          </div>

          {masterTab === 'uoms' && (
            <div className="grid gap-3 lg:grid-cols-2">
              <SectionCard title="计量单位" description="支持整数校验与跨模块复用" icon={Ruler} flush>
                <div className="grid gap-2 border-b border-slate-200 bg-slate-50 p-3 sm:grid-cols-[100px_1fr_auto_auto]">
                  <TextInput
                    value={newUom.code}
                    onChange={(e) => setNewUom({ ...newUom, code: e.target.value })}
                    placeholder="编码 如 BOX"
                  />
                  <TextInput
                    value={newUom.name}
                    onChange={(e) => setNewUom({ ...newUom, name: e.target.value })}
                    placeholder="中文名称 如 箱"
                  />
                  <label className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={newUom.must_be_whole_number}
                      onChange={(e) =>
                        setNewUom({ ...newUom, must_be_whole_number: e.target.checked })
                      }
                      className="accent-[#2F567E]"
                    />
                    仅整数
                  </label>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={Plus}
                    loading={busyKey === 'add-uom'}
                    onClick={() => void handleAddUom()}
                  >
                    添加
                  </Button>
                </div>
                {mastersLoading ? (
                  <LoadingState compact />
                ) : uoms.length === 0 ? (
                  <EmptyState compact title="暂无计量单位" />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {uoms.map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                            {u.code}
                          </span>
                          <span className="font-medium text-slate-900">{u.name}</span>
                          {u.must_be_whole_number && <StatusBadge tone="sky">整数</StatusBadge>}
                        </div>
                        <IconButton
                          icon={Trash2}
                          label="删除单位"
                          variant="danger-outline"
                          className="md:h-8 md:w-8"
                          onClick={async () => {
                            const ok = await confirm({ title: `删除计量单位「${u.name}」？`, confirmText: '删除' })
                            if (!ok) return
                            const res = await platformApi.deleteUom(u.id)
                            if (res.code === 0) {
                              toast.success('已删除')
                              await loadMasters('uoms')
                            } else {
                              toast.error(res.message || '删除失败')
                            }
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>

              <SectionCard title="多单位换算规则" description="如 1 箱 (BOX) = 12 件 (PCS)" icon={Ruler} flush>
                <div className="grid gap-2 border-b border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_90px_auto]">
                  <SelectInput
                    value={newConv.from_uom}
                    onChange={(e) => setNewConv({ ...newConv, from_uom: e.target.value })}
                  >
                    <option value="">源单位</option>
                    {uoms.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code} ({u.name})
                      </option>
                    ))}
                  </SelectInput>
                  <SelectInput
                    value={newConv.to_uom}
                    onChange={(e) => setNewConv({ ...newConv, to_uom: e.target.value })}
                  >
                    <option value="">目标单位</option>
                    {uoms.map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code} ({u.name})
                      </option>
                    ))}
                  </SelectInput>
                  <TextInput
                    type="number"
                    step="any"
                    value={newConv.factor}
                    onChange={(e) => setNewConv({ ...newConv, factor: e.target.value })}
                    placeholder="系数"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    icon={Plus}
                    loading={busyKey === 'add-conv'}
                    onClick={() => void handleAddConversion()}
                  >
                    保存
                  </Button>
                </div>
                {uomConversions.length === 0 ? (
                  <EmptyState compact title="暂无单位换算规则" description="按需添加箱/件、千克/克等换算系数。" />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {uomConversions.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                        <span className="font-mono text-xs font-medium text-slate-800">
                          1 {c.from_uom} = <strong className="text-[#2F567E]">{c.factor}</strong> {c.to_uom}
                        </span>
                        <IconButton
                          icon={Trash2}
                          label="删除换算"
                          variant="danger-outline"
                          className="md:h-8 md:w-8"
                          onClick={async () => {
                            const res = await platformApi.deleteUomConversion(c.id)
                            if (res.code === 0) {
                              toast.success('已删除换算规则')
                              await loadMasters('uoms')
                            }
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>
          )}

          {masterTab === 'rates' && (
            <SectionCard title="多币种汇率维护" description="财务折算、应收应付核销汇兑损益及外贸回退牌价共用" icon={Coins} flush>
              <div className="grid gap-2 border-b border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-[90px_90px_110px_140px_1fr_auto]">
                <TextInput
                  value={newRate.from_currency}
                  onChange={(e) => setNewRate({ ...newRate, from_currency: e.target.value })}
                  placeholder="原币 USD"
                />
                <TextInput
                  value={newRate.to_currency}
                  onChange={(e) => setNewRate({ ...newRate, to_currency: e.target.value })}
                  placeholder="目标 CNY"
                />
                <TextInput
                  type="number"
                  step="0.0001"
                  value={newRate.rate}
                  onChange={(e) => setNewRate({ ...newRate, rate: e.target.value })}
                  placeholder="汇率"
                />
                <TextInput
                  type="date"
                  value={newRate.effective_date}
                  onChange={(e) => setNewRate({ ...newRate, effective_date: e.target.value })}
                />
                <TextInput
                  value={newRate.notes}
                  onChange={(e) => setNewRate({ ...newRate, notes: e.target.value })}
                  placeholder="备注（选填）"
                />
                <Button
                  size="sm"
                  variant="primary"
                  icon={Plus}
                  loading={busyKey === 'add-rate'}
                  onClick={() => void handleAddRate()}
                >
                  登记汇率
                </Button>
              </div>
              <DataTable
                rows={rates}
                columns={rateColumns}
                rowKey={(row) => row.id}
                loading={mastersLoading}
                empty={<EmptyState compact icon={Coins} title="暂无汇率记录" />}
              />
            </SectionCard>
          )}

          {masterTab === 'territories' && (
            <SectionCard title="销售区域" description="按市场区域统计 CRM 客户与订单业绩" icon={Globe} flush>
              <div className="grid gap-2 border-b border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_180px_auto_auto]">
                <TextInput
                  value={newTerritory.name}
                  onChange={(e) => setNewTerritory({ ...newTerritory, name: e.target.value })}
                  placeholder="区域名称，如：华东区 / 北美市场"
                />
                <SelectInput
                  value={newTerritory.parent_id}
                  onChange={(e) => setNewTerritory({ ...newTerritory, parent_id: e.target.value })}
                >
                  <option value="">顶级区域（无上级）</option>
                  {territories.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </SelectInput>
                <label className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={newTerritory.is_group}
                    onChange={(e) => setNewTerritory({ ...newTerritory, is_group: e.target.checked })}
                    className="accent-[#2F567E]"
                  />
                  区域分组
                </label>
                <Button
                  size="sm"
                  variant="primary"
                  icon={Plus}
                  loading={busyKey === 'add-territory'}
                  onClick={() => void handleAddTerritory()}
                >
                  添加区域
                </Button>
              </div>
              {mastersLoading ? (
                <LoadingState compact />
              ) : territories.length === 0 ? (
                <EmptyState compact title="暂无销售区域" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {territories.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">{t.name}</span>
                        {t.is_group && <StatusBadge tone="sky">分组</StatusBadge>}
                        {t.parent_id && (
                          <span className="text-xs text-slate-400">
                            上级：{territories.find((p) => p.id === t.parent_id)?.name || `#${t.parent_id}`}
                          </span>
                        )}
                      </div>
                      <IconButton
                        icon={Trash2}
                        label="删除区域"
                        variant="danger-outline"
                        className="md:h-8 md:w-8"
                        onClick={async () => {
                          const ok = await confirm({ title: `删除销售区域「${t.name}」？`, confirmText: '删除' })
                          if (!ok) return
                          const res = await platformApi.deleteTerritory(t.id)
                          if (res.code === 0) {
                            toast.success('已删除')
                            await loadMasters('territories')
                          }
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}

          {masterTab === 'branches' && (
            <SectionCard title="分支机构 / 办事处" description="管理公司各地办公地点与办事处档案" icon={MapPin} flush>
              <div className="grid gap-2 border-b border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-[110px_1fr_1fr_140px_auto]">
                <TextInput
                  value={newBranch.code}
                  onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })}
                  placeholder="编码 如 SZ"
                />
                <TextInput
                  value={newBranch.name}
                  onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })}
                  placeholder="分支机构名称"
                />
                <TextInput
                  value={newBranch.address}
                  onChange={(e) => setNewBranch({ ...newBranch, address: e.target.value })}
                  placeholder="办公地址（选填）"
                />
                <TextInput
                  value={newBranch.phone}
                  onChange={(e) => setNewBranch({ ...newBranch, phone: e.target.value })}
                  placeholder="电话（选填）"
                />
                <Button
                  size="sm"
                  variant="primary"
                  icon={Plus}
                  loading={busyKey === 'add-branch'}
                  onClick={() => void handleAddBranch()}
                >
                  添加
                </Button>
              </div>
              {mastersLoading ? (
                <LoadingState compact />
              ) : branches.length === 0 ? (
                <EmptyState compact title="暂无分支机构" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {branches.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                            {b.code}
                          </span>
                          <span className="font-semibold text-slate-900">{b.name}</span>
                        </div>
                        {(b.address || b.phone) && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            {[b.address, b.phone].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                      <IconButton
                        icon={Trash2}
                        label="删除分支机构"
                        variant="danger-outline"
                        className="md:h-8 md:w-8"
                        onClick={async () => {
                          const ok = await confirm({ title: `删除分支机构「${b.name}」？`, confirmText: '删除' })
                          if (!ok) return
                          const res = await platformApi.deleteBranch(b.id)
                          if (res.code === 0) {
                            toast.success('已删除')
                            await loadMasters('branches')
                          }
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}

          {masterTab === 'terms' && (
            <SectionCard
              title="条款与条件模板"
              description="支持 {{company_name}}、{{doc_no}}、{{date}} 占位符，供报价单、合同、PO 与发票打印套用"
              icon={FileText}
              flush
              actions={
                <Button
                  size="sm"
                  variant="primary"
                  icon={Plus}
                  onClick={() =>
                    setTermsModal({
                      title: '',
                      scope: 'selling',
                      content: '',
                      is_default: false,
                      enabled: true,
                    })
                  }
                >
                  新建条款模板
                </Button>
              }
            >
              {mastersLoading ? (
                <LoadingState compact />
              ) : termsList.length === 0 ? (
                <EmptyState compact title="暂无条款模板" description="点击右上角创建常用销售、采购或发票条款。" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {termsList.map((tpl) => (
                    <li key={tpl.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{tpl.title}</span>
                          <StatusBadge tone="sky">
                            {TERMS_SCOPE_LABELS[tpl.scope] || tpl.scope}
                          </StatusBadge>
                          {tpl.is_default && <StatusBadge tone="emerald">默认</StatusBadge>}
                        </div>
                        <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-slate-500">
                          {tpl.content || '（无正文）'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          onClick={() =>
                            setTermsModal({
                              id: tpl.id,
                              title: tpl.title,
                              scope: tpl.scope,
                              content: tpl.content,
                              is_default: tpl.is_default,
                              enabled: tpl.enabled,
                            })
                          }
                        >
                          编辑
                        </Button>
                        <IconButton
                          icon={Trash2}
                          label="删除条款"
                          variant="danger-outline"
                          className="md:h-8 md:w-8"
                          onClick={async () => {
                            const ok = await confirm({ title: `删除条款模板「${tpl.title}」？`, confirmText: '删除' })
                            if (!ok) return
                            const res = await platformApi.deleteTerms(tpl.id)
                            if (res.code === 0) {
                              toast.success('已删除')
                              await loadMasters('terms')
                            }
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}

          {masterTab === 'departments' && (
            <SectionCard
              title="组织部门架构"
              description="复用并扩展现有部门体系，支持上下级部门树与部门主管（用于审批流「部门主管审核」节点）。"
              icon={Users}
              flush
            >
              {mastersLoading ? (
                <LoadingState compact />
              ) : departments.length === 0 ? (
                <EmptyState compact title="暂无部门" description="请先在「权限与授权中心」创建部门。" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {departments.map((dept) => (
                    <li key={dept.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <div>
                        <div className="flex items-center gap-2">
                          {dept.code && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600">
                              {dept.code}
                            </span>
                          )}
                          <span className="font-semibold text-slate-900">{dept.name}</span>
                          <StatusBadge tone="slate">{dept.member_count} 人</StatusBadge>
                          {dept.manager_name && (
                            <StatusBadge tone="emerald">主管：{dept.manager_name}</StatusBadge>
                          )}
                        </div>
                        {dept.description && (
                          <div className="mt-0.5 text-xs text-slate-500">{dept.description}</div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}
        </div>
      )}

      {/* Mode Switch Change Preview Modal */}
      <Modal
        open={Boolean(modePreview)}
        onClose={() => setModePreview(null)}
        busy={busyKey === 'mode-commit'}
        title={
          modePreview
            ? `确认切换为「${getCompanyModePreset(modePreview.targetMode).label}」？`
            : '确认切换模式'
        }
        description="系统已为您预演本次模式切换影响的模块清单，确认后全站导航与工作台将立即生效。"
        icon={Layers}
        iconTone="sky"
        footer={
          <>
            <Button onClick={() => setModePreview(null)} disabled={busyKey === 'mode-commit'}>
              取消
            </Button>
            <Button
              variant="primary"
              icon={CheckCircle2}
              loading={busyKey === 'mode-commit'}
              onClick={() => void confirmSwitchMode()}
            >
              确认切换并立即生效
            </Button>
          </>
        }
      >
        {modePreview && (
          <div className="space-y-4">
            <Notice tone="info">
              关闭模块仅隐藏菜单入口与功能访问，<strong>数据库历史单据与记录永久保留</strong>，随时可 1 键重开无损恢复。
            </Notice>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-emerald-700">
                本次将开启的模块（{modePreview.result.enabled_added.length}）
              </div>
              {modePreview.result.enabled_added.length === 0 ? (
                <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-400">
                  无新增开启模块
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {modePreview.result.enabled_added.map((key) => (
                    <StatusBadge key={key} tone="emerald" dot>
                      + {getModuleMeta(key)?.label || key}
                    </StatusBadge>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-600">
                本次将隐藏的模块（{modePreview.result.enabled_removed.length}）
              </div>
              {modePreview.result.enabled_removed.length === 0 ? (
                <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-400">
                  无隐藏模块
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {modePreview.result.enabled_removed.map((key) => (
                    <StatusBadge key={key} tone="slate">
                      - {getModuleMeta(key)?.label || key}
                    </StatusBadge>
                  ))}
                </div>
              )}
            </div>

            {modePreview.result.enabled_removed.includes('trade') && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  该模式默认隐藏「外贸供应链」入口（数据不删）。如您同时经营外贸与项目服务，切换后可随时在下方单独勾回「外贸供应链」。
                </span>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Terms Editor Modal */}
      <Modal
        open={Boolean(termsModal)}
        onClose={() => setTermsModal(null)}
        busy={busyKey === 'save-terms'}
        title={termsModal?.id ? '编辑条款模板' : '新建条款模板'}
        icon={FileText}
        footer={
          <>
            <Button onClick={() => setTermsModal(null)}>取消</Button>
            <Button
              variant="primary"
              icon={Save}
              loading={busyKey === 'save-terms'}
              onClick={() => void handleSaveTerms()}
            >
              保存条款
            </Button>
          </>
        }
      >
        {termsModal && (
          <div className="space-y-3">
            <Field label="条款名称" required>
              <TextInput
                value={termsModal.title}
                onChange={(e) => setTermsModal({ ...termsModal, title: e.target.value })}
                placeholder="如：标准采购验收与付款条款"
              />
            </Field>
            <Field label="适用范围">
              <SelectInput
                value={termsModal.scope}
                onChange={(e) =>
                  setTermsModal({ ...termsModal, scope: e.target.value as ErpTermsScope })
                }
              >
                {(Object.entries(TERMS_SCOPE_LABELS) as Array<[ErpTermsScope, string]>).map(
                  ([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ),
                )}
              </SelectInput>
            </Field>
            <Field label="条款正文" hint="可用占位符：{{company_name}}、{{doc_no}}、{{date}}">
              <TextArea
                rows={6}
                value={termsModal.content}
                onChange={(e) => setTermsModal({ ...termsModal, content: e.target.value })}
                placeholder="1. 交货期以订单确认日期为准..."
              />
            </Field>
            <SwitchField
              label="设为该适用范围默认条款"
              checked={termsModal.is_default}
              onChange={(checked) => setTermsModal({ ...termsModal, is_default: checked })}
            />
          </div>
        )}
      </Modal>
    </AdminShell>
  )
}
