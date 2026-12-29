import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Archive,
  CheckCircle2,
  Clock,
  Download,
  KeyRound,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react'
import { ApiError, del, downloadCsv, get, patch, post } from '../api'
import {
  ConfirmDialog,
  EmptyState,
  ErrorPanel,
  Field,
  Modal,
  Notice,
  PageHeader,
  PageLoader,
  StatusBadge,
  Switch,
  cn,
  formatDate,
  formatDateTime,
  formatMoney,
  useAsyncData,
  useToast,
} from '../ui'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const STATUS_TABS = [
  { value: 'all', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'reserved', label: 'Reserved' },
  { value: 'occupied', label: 'Occupied' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'archived', label: 'Archived' },
]

function centsToDollarInput(cents) {
  if (cents == null) return ''
  const dollars = Number(cents) / 100
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2)
}

function sizeLabel(unit) {
  return unit.exactSize || unit.unitTypeDims || ''
}

function dimensionLabel(unit) {
  const parts = []
  if (unit.widthFt != null && unit.widthFt !== '') parts.push(`${unit.widthFt} ft wide`)
  if (unit.depthFt != null && unit.depthFt !== '') parts.push(`${unit.depthFt} ft deep`)
  return parts.join(' × ')
}

function activeInfo(unit) {
  if (unit.activeRental) {
    const name = unit.customerName || unit.activeRental.customerName
    const bits = [`Occupied by ${name || 'customer'}`]
    if (unit.activeRental.moveInDate) bits.push(`Moved in ${formatDate(unit.activeRental.moveInDate)}`)
    if (unit.activeRental.monthlyRateCents != null) bits.push(`${formatMoney(unit.activeRental.monthlyRateCents)}/month`)
    return bits.join(' · ')
  }
  if (unit.activeReservation) {
    const name = unit.customerName || unit.activeReservation.customerName
    const bits = [`On hold for ${name || 'customer'}`]
    if (unit.activeReservation.holdExpiresAt) bits.push(`Hold expires ${formatDateTime(unit.activeReservation.holdExpiresAt)}`)
    return bits.join(' · ')
  }
  if (unit.customerName && (unit.status === 'reserved' || unit.status === 'occupied')) {
    return `Customer: ${unit.customerName}`
  }
  return ''
}

function parseOptionalPositive(raw, max) {
  const text = String(raw ?? '').trim()
  if (!text) return { value: null }
  const number = Number(text.replace(/[$,]/g, ''))
  if (Number.isNaN(number) || number <= 0) return { error: 'Enter a number greater than 0, or leave this blank.' }
  if (number > max) return { error: `Please enter ${max} or less.` }
  return { value: number }
}

function validateUnitForm(form, categories, unitTypes, { isEditingReservedOrOccupied = false } = {}) {
  const errors = {}
  const unitNumber = form.unitNumber.trim()
  if (!unitNumber) errors.unitNumber = 'Enter a unit number.'
  else if (unitNumber.length > 40) errors.unitNumber = 'Use 40 characters or fewer.'

  if (!form.categoryId) errors.categoryId = 'Choose a category.'
  if (!form.unitTypeId) errors.unitTypeId = 'Choose a storage type.'
  if (form.categoryId && form.unitTypeId) {
    const type = unitTypes.find((t) => t.id === form.unitTypeId)
    if (!type) errors.unitTypeId = 'Choose a valid storage type.'
    else if (type.categoryId !== form.categoryId) {
      errors.unitTypeId = 'That storage type belongs to a different category.'
    }
  }
  if (!categories.some((c) => c.id === form.categoryId) && form.categoryId) {
    errors.categoryId = 'Choose a valid category.'
  }

  if (form.exactSize.trim().length > 80) errors.exactSize = 'Use 80 characters or fewer.'
  if (form.notes.trim().length > 2000) errors.notes = 'Use 2,000 characters or fewer.'

  const width = parseOptionalPositive(form.widthFt, 500)
  if (width.error) errors.widthFt = width.error
  const depth = parseOptionalPositive(form.depthFt, 5000)
  if (depth.error) errors.depthFt = depth.error

  let monthlyPriceCents = null
  const priceText = String(form.monthlyPrice ?? '').trim()
  if (priceText) {
    const dollars = Number(priceText.replace(/[$,]/g, ''))
    if (Number.isNaN(dollars) || dollars < 0) {
      errors.monthlyPrice = 'Enter a price of 0 or more, or leave this blank for “Call for pricing”.'
    } else {
      monthlyPriceCents = Math.round(dollars * 100)
      if (monthlyPriceCents > 100_000_000) errors.monthlyPrice = 'That price is too large. Please check it.'
    }
  }

  if (Object.keys(errors).length) return { errors, payload: null }

  const payload = {
    unitNumber,
    categoryId: form.categoryId,
    unitTypeId: form.unitTypeId,
    exactSize: form.exactSize.trim() || null,
    widthFt: width.value,
    depthFt: depth.value,
    monthlyPriceCents,
    notes: form.notes.trim() || null,
  }
  // Category/type are locked on the server while reserved/occupied; the form
  // disables those selects in that case, so sending the unchanged values is safe.
  void isEditingReservedOrOccupied
  return { errors, payload }
}

// ---------------------------------------------------------------------------
// CSV parsing (import)
// ---------------------------------------------------------------------------
function parseCsvText(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const input = String(text || '').replace(/^\uFEFF/, '')
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }
    if (ch === '"' && field === '') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === ',') {
      row.push(field)
      field = ''
      i += 1
      continue
    }
    if (ch === '\r') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += input[i + 1] === '\n' ? 2 : 1
      continue
    }
    if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += 1
      continue
    }
    field += ch
    i += 1
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''))
}

function normalizeHeader(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

const HEADER_ALIASES = {
  unitnumber: 'unitNumber',
  category: 'category',
  categoryname: 'category',
  categoryid: 'category',
  type: 'type',
  unittype: 'type',
  unittypename: 'type',
  unittypeid: 'type',
  size: 'size',
  exactsize: 'size',
  widthft: 'widthFt',
  depthft: 'depthFt',
  monthlypriceusd: 'monthlyPriceUsd',
  monthlyprice: 'monthlyPriceUsd',
  monthlyrentusd: 'monthlyPriceUsd',
  price: 'monthlyPriceUsd',
  status: 'status',
  notes: 'notes',
  note: 'notes',
}

function parseImportText(text, categories, unitTypes, existingUnits) {
  const errors = []
  const rows = []
  if (!String(text || '').trim()) return { rows, errors }

  let parsed
  try {
    parsed = parseCsvText(text)
  } catch {
    return { rows, errors: ['Row 1: This file could not be read as CSV. Check the formatting and try again.'] }
  }
  if (!parsed.length) return { rows, errors: ['Row 1: No rows found. Add the header row and at least one unit.'] }

  const header = parsed[0]
  const columnIndex = {}
  header.forEach((cell, index) => {
    const canonical = HEADER_ALIASES[normalizeHeader(cell)]
    if (canonical && columnIndex[canonical] === undefined) columnIndex[canonical] = index
  })

  const missing = []
  if (columnIndex.unitNumber === undefined) missing.push('unit_number')
  if (columnIndex.category === undefined) missing.push('category')
  if (columnIndex.type === undefined) missing.push('type')
  if (missing.length) {
    return {
      rows,
      errors: [
        `Row 1: Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Use the header: unit_number,category,type,size,width_ft,depth_ft,monthly_price_usd,status,notes`,
      ],
    }
  }

  const dataRows = parsed.slice(1)
  if (dataRows.length > 1000) {
    errors.push(`Row 1: This file has ${dataRows.length} rows. Import at most 1,000 units at a time.`)
  }

  const cellFor = (cells, key) => {
    const index = columnIndex[key]
    if (index === undefined) return ''
    return String(cells[index] ?? '').trim()
  }

  const seen = new Set()
  const existingNumbers = new Set((existingUnits || []).map((u) => String(u.unitNumber || '').trim().toLowerCase()))

  dataRows.forEach((cells, offset) => {
    const line = offset + 2
    const rowErrors = []
    const unitNumber = cellFor(cells, 'unitNumber')
    const categoryRaw = cellFor(cells, 'category')
    const typeRaw = cellFor(cells, 'type')
    const sizeRaw = cellFor(cells, 'size')
    const widthRaw = cellFor(cells, 'widthFt')
    const depthRaw = cellFor(cells, 'depthFt')
    const priceRaw = cellFor(cells, 'monthlyPriceUsd')
    const statusRaw = cellFor(cells, 'status')
    const notesRaw = cellFor(cells, 'notes')

    if (!unitNumber) rowErrors.push('enter a unit_number')
    else if (unitNumber.length > 40) rowErrors.push('unit_number is too long (40 characters max)')
    if (unitNumber) {
      const key = unitNumber.toLowerCase()
      if (seen.has(key)) rowErrors.push(`unit number “${unitNumber}” appears more than once in this file`)
      seen.add(key)
      if (existingNumbers.has(key)) rowErrors.push(`unit number “${unitNumber}” already exists`)
    }

    let category = null
    if (!categoryRaw) rowErrors.push('enter a category')
    else {
      const needle = categoryRaw.toLowerCase()
      category =
        categories.find(
          (c) =>
            String(c.id).toLowerCase() === needle ||
            String(c.slug || '').toLowerCase() === needle ||
            String(c.name || '').toLowerCase() === needle,
        ) || null
      if (!category) rowErrors.push(`category “${categoryRaw}” was not found`)
    }

    let type = null
    if (!typeRaw) rowErrors.push('enter a type')
    else {
      const needle = typeRaw.toLowerCase()
      type =
        unitTypes.find(
          (t) => String(t.id).toLowerCase() === needle || String(t.name || '').toLowerCase() === needle,
        ) || null
      if (!type) rowErrors.push(`type “${typeRaw}” was not found`)
    }

    if (category && type && type.categoryId !== category.id) {
      rowErrors.push(`type “${type.name}” belongs to a different category`)
    }
    if (sizeRaw.length > 80) rowErrors.push('size is too long (80 characters max)')

    const width = parseOptionalPositive(widthRaw, 500)
    if (width.error) rowErrors.push(`width_ft: ${width.error}`)
    const depth = parseOptionalPositive(depthRaw, 5000)
    if (depth.error) rowErrors.push(`depth_ft: ${depth.error}`)

    let monthlyPriceCents = null
    if (priceRaw) {
      const dollars = Number(priceRaw.replace(/[$,"]/g, ''))
      if (Number.isNaN(dollars) || dollars < 0) rowErrors.push('monthly_price_usd must be 0 or more, or blank')
      else {
        monthlyPriceCents = Math.round(dollars * 100)
        if (monthlyPriceCents > 100_000_000) rowErrors.push('monthly_price_usd is too large')
      }
    }

    let status = 'available'
    const statusText = statusRaw.toLowerCase()
    if (statusText) {
      if (statusText === 'available' || statusText === 'maintenance') status = statusText
      else rowErrors.push(`status “${statusRaw}” is not supported for import — use available or maintenance (leave blank for available)`)
    }
    if (notesRaw.length > 2000) rowErrors.push('notes is too long (2,000 characters max)')

    if (rowErrors.length) {
      errors.push(`Row ${line}: ${rowErrors.join('; ')}.`)
      return
    }

    rows.push({
      unitNumber,
      categoryId: category.id,
      unitTypeId: type.id,
      exactSize: sizeRaw || null,
      widthFt: width.value,
      depthFt: depth.value,
      monthlyPriceCents,
      status,
      notes: notesRaw || null,
    })
  })

  return { rows, errors }
}

function csvEscape(value) {
  const text = String(value ?? '')
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function UnitsPage() {
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const handledDeepLinkRef = useRef(false)

  const [includeArchived, setIncludeArchived] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('')

  const [selectedId, setSelectedId] = useState(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingUnit, setEditingUnit] = useState(null)
  const [formBusy, setFormBusy] = useState(false)
  const [formErrors, setFormErrors] = useState({})
  const [form, setForm] = useState({
    unitNumber: '',
    categoryId: '',
    unitTypeId: '',
    exactSize: '',
    widthFt: '',
    depthFt: '',
    monthlyPrice: '',
    status: 'available',
    notes: '',
  })

  const [importOpen, setImportOpen] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [importBusy, setImportBusy] = useState(false)

  const [archiveTarget, setArchiveTarget] = useState(null)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [busyUnitId, setBusyUnitId] = useState(null)
  const [exportBusy, setExportBusy] = useState(false)

  const { data, loading, error, reload } = useAsyncData(
    () => get(`/admin/units?includeArchived=${includeArchived ? '1' : '0'}`),
    [includeArchived],
  )

  const units = useMemo(() => data?.units || [], [data])
  const categories = useMemo(() => data?.categories || [], [data])
  const unitTypes = useMemo(() => data?.unitTypes || [], [data])

  const selectedUnit = useMemo(
    () => (selectedId ? units.find((u) => u.id === selectedId) || null : null),
    [selectedId, units],
  )

  const counts = useMemo(() => {
    const result = { all: units.length, available: 0, reserved: 0, occupied: 0, maintenance: 0, archived: 0 }
    for (const unit of units) {
      if (result[unit.status] != null) result[unit.status] += 1
    }
    return result
  }, [units])

  const filteredUnits = useMemo(() => {
    const query = search.trim().toLowerCase()
    return units.filter((unit) => {
      if (statusFilter !== 'all' && unit.status !== statusFilter) return false
      if (categoryFilter && unit.categoryId !== categoryFilter) return false
      if (!query) return true
      const haystack = [
        unit.unitNumber,
        unit.unitTypeName,
        unit.unitTypeDims,
        unit.exactSize,
        unit.categoryName,
        unit.notes,
        unit.customerName,
        unit.activeReservation?.customerName,
        unit.activeRental?.customerName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  }, [units, search, statusFilter, categoryFilter])

  const filtersActive = Boolean(search.trim() || categoryFilter || statusFilter !== 'all')

  function clearFilters() {
    setSearch('')
    setCategoryFilter('')
    setStatusFilter('all')
  }

  function selectStatus(next) {
    setStatusFilter(next)
    if (next === 'archived') setIncludeArchived(true)
  }

  function toggleIncludeArchived(next) {
    setIncludeArchived(next)
    if (!next && statusFilter === 'archived') setStatusFilter('all')
  }

  // ---- Deep links (?new=1 / ?import=1) ----
  function removeDeepLinkParams(params) {
    const next = new URLSearchParams(params)
    if (!next.has('new') && !next.has('import')) return
    next.delete('new')
    next.delete('import')
    setSearchParams(next, { replace: true })
  }

  function openCreateUnit() {
    const activeCategories = categories.filter((c) => c.isActive !== false)
    const firstCategory = activeCategories[0] || categories[0] || null
    const firstType = firstCategory
      ? unitTypes.find((t) => t.categoryId === firstCategory.id && t.isActive !== false) || null
      : null
    setEditingUnit(null)
    setFormErrors({})
    setForm({
      unitNumber: '',
      categoryId: firstCategory?.id || '',
      unitTypeId: firstType?.id || '',
      exactSize: '',
      widthFt: '',
      depthFt: '',
      monthlyPrice: '',
      status: 'available',
      notes: '',
    })
    setFormOpen(true)
  }

  function openEditUnit(unit) {
    // Close the details drawer first so the edit modal is the only dialog open.
    setSelectedId(null)
    setEditingUnit(unit)
    setFormErrors({})
    setForm({
      unitNumber: unit.unitNumber || '',
      categoryId: unit.categoryId || '',
      unitTypeId: unit.unitTypeId || '',
      exactSize: unit.exactSize || '',
      widthFt: unit.widthFt ?? '',
      depthFt: unit.depthFt ?? '',
      monthlyPrice: centsToDollarInput(unit.monthlyPriceCents),
      status: unit.status || 'available',
      notes: unit.notes || '',
    })
    setFormOpen(true)
  }

  useEffect(() => {
    if (!data || loading || handledDeepLinkRef.current) return
    const wantsNew = searchParams.get('new') === '1'
    const wantsImport = searchParams.get('import') === '1'
    if (!wantsNew && !wantsImport) return
    handledDeepLinkRef.current = true
    if (wantsNew) openCreateUnit()
    else setImportOpen(true)
    removeDeepLinkParams(searchParams)
    // openCreateUnit/removeDeepLinkParams are stable enough for this one-shot effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, loading, searchParams])

  function closeForm() {
    if (formBusy) return
    setFormOpen(false)
    setEditingUnit(null)
    removeDeepLinkParams(searchParams)
  }

  function closeImport() {
    if (importBusy) return
    setImportOpen(false)
    removeDeepLinkParams(searchParams)
  }

  // ---- Form ----
  const editingTypeLocked = Boolean(
    editingUnit && (editingUnit.status === 'reserved' || editingUnit.status === 'occupied'),
  )

  const formTypeOptions = useMemo(() => {
    if (!form.categoryId) return []
    return unitTypes.filter(
      (t) => t.categoryId === form.categoryId && (t.isActive !== false || t.id === form.unitTypeId),
    )
  }, [unitTypes, form.categoryId, form.unitTypeId])

  const formCategoryOptions = useMemo(() => {
    return categories.filter((c) => c.isActive !== false || c.id === form.categoryId || c.id === categoryFilter)
  }, [categories, form.categoryId, categoryFilter])

  const selectedFormType = unitTypes.find((t) => t.id === form.unitTypeId) || null

  function handleFormCategoryChange(event) {
    const categoryId = event.target.value
    const typesForCategory = unitTypes.filter(
      (t) => t.categoryId === categoryId && (t.isActive !== false || t.id === form.unitTypeId),
    )
    const stillValid = typesForCategory.some((t) => t.id === form.unitTypeId)
    const unitTypeId = stillValid ? form.unitTypeId : typesForCategory[0]?.id || ''
    setForm((prev) => ({ ...prev, categoryId, unitTypeId }))
    setFormErrors((prev) => ({ ...prev, categoryId: undefined, unitTypeId: undefined }))
  }

  function handleFormTypeChange(event) {
    const unitTypeId = event.target.value
    const nextType = unitTypes.find((t) => t.id === unitTypeId) || null
    const previousType = unitTypes.find((t) => t.id === form.unitTypeId) || null
    setForm((prev) => {
      const shouldDefaultSize =
        !prev.exactSize.trim() || (previousType && prev.exactSize === previousType.dims)
      return {
        ...prev,
        unitTypeId,
        exactSize: shouldDefaultSize ? nextType?.dims || '' : prev.exactSize,
      }
    })
    setFormErrors((prev) => ({ ...prev, unitTypeId: undefined }))
  }

  async function submitUnit(event) {
    event.preventDefault()
    const { errors: errs, payload } = validateUnitForm(form, categories, unitTypes, {
      isEditingReservedOrOccupied: editingTypeLocked,
    })
    setFormErrors(errs)
    if (!payload) {
      toast.error('Please fix the highlighted fields, then try again.')
      return
    }
    setFormBusy(true)
    try {
      if (editingUnit) {
        await patch(`/admin/units/${editingUnit.id}`, payload)
        toast.success(`Unit ${payload.unitNumber} updated.`)
      } else {
        await post('/admin/units', { ...payload, status: form.status })
        toast.success(`Unit ${payload.unitNumber} added.`)
      }
      setFormOpen(false)
      setEditingUnit(null)
      setSelectedId(null)
      reload()
    } catch (err) {
      toast.error(err?.message || 'That unit could not be saved. Try again.')
      // Keep the modal open so nothing the owner typed is lost.
    } finally {
      setFormBusy(false)
    }
  }

  // ---- Card / drawer actions ----
  async function toggleStatus(unit) {
    const next = unit.status === 'available' ? 'maintenance' : 'available'
    setBusyUnitId(unit.id)
    try {
      await post(`/admin/units/${unit.id}/status`, { status: next })
      toast.success(
        next === 'maintenance'
          ? `Unit ${unit.unitNumber} marked for maintenance.`
          : `Unit ${unit.unitNumber} marked available.`,
      )
      reload()
    } catch (err) {
      toast.error(err?.message || 'That status could not be changed. Try again.')
    } finally {
      setBusyUnitId(null)
    }
  }

  async function confirmArchive() {
    if (!archiveTarget) return
    setArchiveBusy(true)
    try {
      await post(`/admin/units/${archiveTarget.id}/archive`, {})
      toast.success(`Unit ${archiveTarget.unitNumber} archived.`)
      setArchiveTarget(null)
      setSelectedId(null)
      reload()
    } catch (err) {
      toast.error(err?.message || 'That unit could not be archived. Try again.')
    } finally {
      setArchiveBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await del(`/admin/units/${deleteTarget.id}`)
      toast.success(`Unit ${deleteTarget.unitNumber} deleted permanently.`)
      setDeleteTarget(null)
      setSelectedId(null)
      reload()
    } catch (err) {
      setDeleteTarget(null)
      if ((err instanceof ApiError && err.code === 'unit_has_history') || err?.status === 409) {
        toast.error(
          `${err.message} Archive this unit instead to keep your records — archiving is available in the unit details.`,
        )
      } else {
        toast.error(err?.message || 'That unit could not be deleted. Try again.')
      }
    } finally {
      setDeleteBusy(false)
    }
  }

  async function handleExport() {
    setExportBusy(true)
    try {
      const filename = `schultz-units-${new Date().toISOString().slice(0, 10)}.csv`
      await downloadCsv('/admin/units/export', filename)
      toast.success('Units exported as a CSV file.')
    } catch (err) {
      toast.error(err?.message || 'The export could not be created. Try again.')
    } finally {
      setExportBusy(false)
    }
  }

  // ---- Import ----
  const importResult = useMemo(
    () => parseImportText(csvText, categories, unitTypes, units),
    [csvText, categories, unitTypes, units],
  )
  const importRows = importResult.rows
  const importErrors = importResult.errors
  const hasCsv = Boolean(csvText.trim())
  const importReady = hasCsv && importErrors.length === 0 && importRows.length > 0

  function handleImportFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setCsvText(String(reader.result || ''))
    reader.onerror = () => toast.error('That file could not be read. Paste the CSV text instead, or try another file.')
    reader.readAsText(file)
    event.target.value = ''
  }

  function downloadTemplate() {
    const firstCategory = categories.find((c) => c.isActive !== false) || categories[0] || null
    const firstType = firstCategory
      ? unitTypes.find((t) => t.categoryId === firstCategory.id && t.isActive !== false) || unitTypes.find((t) => t.categoryId === firstCategory.id)
      : unitTypes.find((t) => t.isActive !== false) || unitTypes[0] || null
    const categoryName = firstCategory?.name || 'Example category name'
    const typeName = firstType?.name || 'Example type name'
    const dims = firstType?.dims || '10 x 10'
    const width = firstType?.widthFt ?? ''
    const price =
      firstType?.defaultMonthlyPriceCents != null ? (Number(firstType.defaultMonthlyPriceCents) / 100).toFixed(2) : ''
    const header = ['unit_number', 'category', 'type', 'size', 'width_ft', 'depth_ft', 'monthly_price_usd', 'status', 'notes']
    const example = [
      'EXAMPLE-1',
      categoryName,
      typeName,
      dims,
      width,
      '',
      price,
      'available',
      'EXAMPLE ROW — replace with a real unit, or delete this row before importing.',
    ]
    const csv = [header, example].map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n'
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'schultz-units-import-template.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    toast.info('Template downloaded. Replace the EXAMPLE-1 row with your real units before importing.')
  }

  async function submitImport() {
    if (!importReady) return
    setImportBusy(true)
    try {
      const result = await post('/admin/units/import', { rows: importRows })
      const count = result?.imported ?? importRows.length
      toast.success(`Imported ${count} ${count === 1 ? 'unit' : 'units'}.`)
      setImportOpen(false)
      setCsvText('')
      setSelectedId(null)
      removeDeepLinkParams(searchParams)
      reload()
    } catch (err) {
      toast.error(err?.message || 'Those units could not be imported. Fix the rows and try again.')
    } finally {
      setImportBusy(false)
    }
  }

  // ---- Render states ----
  if (loading && !data) {
    return (
      <div className="adm-stack">
        <PageHeader
          title="Storage Units"
          description="See every unit at a glance, add new units, and keep availability up to date."
        />
        <PageLoader label="Loading storage units…" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="adm-stack">
        <PageHeader
          title="Storage Units"
          description="See every unit at a glance, add new units, and keep availability up to date."
        />
        <ErrorPanel error={error} onRetry={reload} title="We could not load your units" />
      </div>
    )
  }

  const tiles = [
    { key: 'available', label: 'Available', tone: 'green', Icon: CheckCircle2, note: 'Ready to rent' },
    { key: 'reserved', label: 'Reserved', tone: 'yellow', Icon: Clock, note: 'On hold for a customer' },
    { key: 'occupied', label: 'Occupied', tone: 'red', Icon: KeyRound, note: 'Customer moved in' },
    { key: 'maintenance', label: 'Maintenance', tone: 'gray', Icon: Wrench, note: 'Not available to rent' },
  ]

  return (
    <div className="adm-stack">
      <PageHeader
        title="Storage Units"
        description="See every unit at a glance, add new units, and keep availability up to date. Tap a unit to view or edit its details."
        actions={
          <>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setImportOpen(true)}>
              <Upload size={17} aria-hidden="true" /> Import CSV
            </button>
            <button
              type="button"
              className="adm-btn adm-btn-secondary"
              onClick={handleExport}
              disabled={exportBusy}
            >
              <Download size={17} aria-hidden="true" /> {exportBusy ? 'Exporting…' : 'Export CSV'}
            </button>
            <button type="button" className="adm-btn adm-btn-primary" onClick={openCreateUnit}>
              <Plus size={17} aria-hidden="true" /> Add unit
            </button>
          </>
        }
      />

      <div className="adm-stats" aria-label="Unit status summary">
        {tiles.map(({ key, label, tone, Icon, note }) => (
          <div key={key} className={cn('adm-stat', `adm-stat--${tone}`)}>
            <span className="adm-stat-icon">
              <Icon size={20} aria-hidden="true" />
            </span>
            <div className="adm-stat-label">{label}</div>
            <div className="adm-stat-value">{counts[key] || 0}</div>
            <div className="adm-stat-note">{note}</div>
          </div>
        ))}
      </div>

      <section className="adm-card" aria-label="Filter storage units">
        <div className="adm-toolbar">
          <div className="adm-search">
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              className="adm-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search unit number, type, category, notes, or customer…"
              aria-label="Search units"
            />
          </div>
          <label className="adm-sr-only" htmlFor="units-category-filter">
            Filter by category
          </label>
          <select
            id="units-category-filter"
            className="adm-select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <span className="adm-row" style={{ gap: 8 }}>
            <span id="units-archived-label" className="adm-strong adm-small">
              Show archived
            </span>
            <Switch
              checked={includeArchived}
              onChange={toggleIncludeArchived}
              label="Show archived units"
            />
          </span>
          {filtersActive && (
            <button type="button" className="adm-btn adm-btn-ghost adm-btn-sm" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>

        <div className="adm-tabs" role="group" aria-label="Filter by status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              className="adm-tab"
              aria-pressed={statusFilter === tab.value}
              onClick={() => selectStatus(tab.value)}
            >
              {tab.label}
              <span className="adm-tab-count">{tab.value === 'all' ? counts.all : counts[tab.value] || 0}</span>
            </button>
          ))}
        </div>

        <p className="adm-muted adm-small adm-mt-4" role="status" style={{ marginBottom: 0 }}>
          Showing {filteredUnits.length} of {units.length} {units.length === 1 ? 'unit' : 'units'}
          {filtersActive ? ' matching your filters' : ''}.
          {!includeArchived ? ' Archived units are hidden — turn on “Show archived” to include them.' : ''}
          {loading ? ' Refreshing…' : ''}
        </p>
      </section>

      {units.length === 0 ? (
        <div className="adm-card">
          <EmptyState
            icon={Package}
            title="No storage units yet"
            action={
              <div className="adm-wrap" style={{ justifyContent: 'center' }}>
                <button type="button" className="adm-btn adm-btn-primary" onClick={openCreateUnit}>
                  <Plus size={17} aria-hidden="true" /> Add your first unit
                </button>
                <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setImportOpen(true)}>
                  <Upload size={17} aria-hidden="true" /> Import CSV
                </button>
              </div>
            }
          >
            Add your real units one at a time, or import a spreadsheet of units to get started quickly. Nothing is shown here until you add real
            inventory.
          </EmptyState>
        </div>
      ) : filteredUnits.length === 0 ? (
        <div className="adm-card">
          <EmptyState
            icon={Search}
            title="No units match those filters"
            action={
              <button type="button" className="adm-btn adm-btn-secondary" onClick={clearFilters}>
                Clear filters
              </button>
            }
          >
            Try a different search, or choose a different status or category above.
          </EmptyState>
        </div>
      ) : (
        <div className="adm-unit-grid">
          {filteredUnits.map((unit) => {
            const info = activeInfo(unit)
            const canToggleStatus = unit.status === 'available' || unit.status === 'maintenance'
            const isToggling = busyUnitId === unit.id
            return (
              <article key={unit.id} className="adm-unit-card">
                <div className="adm-row-between" style={{ alignItems: 'flex-start' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(unit.id)}
                    aria-label={`View details for unit ${unit.unitNumber}`}
                    style={{
                      background: 'none',
                      border: 0,
                      padding: 0,
                      textAlign: 'left',
                      color: 'inherit',
                      font: 'inherit',
                      cursor: 'pointer',
                      minWidth: 0,
                    }}
                  >
                    <span className="adm-unit-number">Unit {unit.unitNumber}</span>
                  </button>
                  <StatusBadge status={unit.status} />
                </div>

                <div className="adm-unit-meta">
                  <span>
                    <strong style={{ color: 'var(--adm-ink)' }}>{unit.unitTypeName || 'Storage type'}</strong>
                    {sizeLabel(unit) ? ` · ${sizeLabel(unit)}` : ''}
                  </span>
                  <span>{unit.categoryName || '—'}</span>
                  {dimensionLabel(unit) && <span>{dimensionLabel(unit)}</span>}
                  {info && <span style={{ color: 'var(--adm-ink)', fontWeight: 550 }}>{info}</span>}
                  {unit.notes && (
                    <span className="adm-truncate" title={unit.notes}>
                      {unit.notes}
                    </span>
                  )}
                </div>

                <div className="adm-unit-foot">
                  <span className="adm-price">
                    {unit.monthlyPriceCents == null ? 'Call for pricing' : `${formatMoney(unit.monthlyPriceCents)} / month`}
                  </span>
                  <span className="adm-wrap" style={{ gap: 6 }}>
                    {canToggleStatus && (
                      <button
                        type="button"
                        className="adm-btn adm-btn-ghost adm-btn-sm"
                        onClick={() => toggleStatus(unit)}
                        disabled={isToggling}
                        aria-label={
                          unit.status === 'available'
                            ? `Mark unit ${unit.unitNumber} for maintenance`
                            : `Mark unit ${unit.unitNumber} available`
                        }
                      >
                        {unit.status === 'available' ? (
                          <>
                            <Wrench size={15} aria-hidden="true" /> Maintenance
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={15} aria-hidden="true" /> Available
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="adm-btn adm-btn-secondary adm-btn-sm"
                      onClick={() => setSelectedId(unit.id)}
                    >
                      View details
                    </button>
                  </span>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* ---- Unit details drawer ---- */}
      <Modal
        open={Boolean(selectedUnit)}
        onClose={() => setSelectedId(null)}
        title={selectedUnit ? `Unit ${selectedUnit.unitNumber}` : 'Unit details'}
        subtitle={
          selectedUnit
            ? `${selectedUnit.unitTypeName || 'Storage unit'}${sizeLabel(selectedUnit) ? ` · ${sizeLabel(selectedUnit)}` : ''}`
            : undefined
        }
        variant="drawer"
        footer={
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => setSelectedId(null)}>
            Close
          </button>
        }
      >
        {selectedUnit && (
          <div className="adm-stack">
            <div className="adm-row-between">
              <StatusBadge status={selectedUnit.status} />
              <span className="adm-price">
                {selectedUnit.monthlyPriceCents == null
                  ? 'Call for pricing'
                  : `${formatMoney(selectedUnit.monthlyPriceCents)} / month`}
              </span>
            </div>

            {selectedUnit.status === 'archived' && (
              <Notice tone="info">
                This unit is archived and read-only. Archived units are hidden from normal availability. There is no restore option here — contact
                support if you need it back.
              </Notice>
            )}
            {(selectedUnit.status === 'reserved' || selectedUnit.status === 'occupied') && (
              <Notice tone="warn">
                Status follows the {selectedUnit.status === 'reserved' ? 'reservation hold' : 'active rental'}. Manage it from Reservations or
                Customers.
              </Notice>
            )}

            <dl className="adm-kv">
              <dt>Storage type</dt>
              <dd>
                {selectedUnit.unitTypeName || '—'}
                {sizeLabel(selectedUnit) ? ` · ${sizeLabel(selectedUnit)}` : ''}
              </dd>
              <dt>Category</dt>
              <dd>{selectedUnit.categoryName || '—'}</dd>
              {(selectedUnit.widthFt != null || selectedUnit.depthFt != null) && (
                <>
                  <dt>Dimensions</dt>
                  <dd>{dimensionLabel(selectedUnit) || '—'}</dd>
                </>
              )}
              <dt>Monthly rent</dt>
              <dd>
                {selectedUnit.monthlyPriceCents == null
                  ? 'Call for pricing'
                  : `${formatMoney(selectedUnit.monthlyPriceCents)} per month`}
              </dd>
              {selectedUnit.customerName && (
                <>
                  <dt>Customer</dt>
                  <dd>{selectedUnit.customerName}</dd>
                </>
              )}
              {selectedUnit.activeReservation && (
                <>
                  <dt>Active hold</dt>
                  <dd>
                    {selectedUnit.activeReservation.customerName || 'Customer'}
                    {selectedUnit.activeReservation.holdExpiresAt
                      ? ` · expires ${formatDateTime(selectedUnit.activeReservation.holdExpiresAt)}`
                      : ''}
                  </dd>
                </>
              )}
              {selectedUnit.activeRental && (
                <>
                  <dt>Active rental</dt>
                  <dd>
                    {selectedUnit.activeRental.customerName || 'Customer'}
                    {selectedUnit.activeRental.moveInDate ? ` · moved in ${formatDate(selectedUnit.activeRental.moveInDate)}` : ''}
                    {selectedUnit.activeRental.monthlyRateCents != null
                      ? ` · ${formatMoney(selectedUnit.activeRental.monthlyRateCents)}/month`
                      : ''}
                  </dd>
                </>
              )}
              <dt>Added</dt>
              <dd>{formatDateTime(selectedUnit.createdAt)}</dd>
              <dt>Last updated</dt>
              <dd>{formatDateTime(selectedUnit.updatedAt)}</dd>
              {selectedUnit.archivedAt && (
                <>
                  <dt>Archived</dt>
                  <dd>{formatDateTime(selectedUnit.archivedAt)}</dd>
                </>
              )}
            </dl>

            {selectedUnit.notes && (
              <div>
                <p className="adm-label" style={{ marginBottom: 6 }}>
                  Notes
                </p>
                <p style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{selectedUnit.notes}</p>
              </div>
            )}

            <div className="adm-stack-sm" style={{ gap: 10 }}>
              {selectedUnit.status !== 'archived' && (
                <button
                  type="button"
                  className="adm-btn adm-btn-primary adm-btn-wide"
                  onClick={() => openEditUnit(selectedUnit)}
                >
                  <Pencil size={17} aria-hidden="true" /> Edit unit
                </button>
              )}

              {(selectedUnit.status === 'available' || selectedUnit.status === 'maintenance') && (
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary adm-btn-wide"
                  onClick={() => toggleStatus(selectedUnit)}
                  disabled={busyUnitId === selectedUnit.id}
                >
                  {selectedUnit.status === 'available' ? (
                    <>
                      <Wrench size={17} aria-hidden="true" /> Mark for maintenance
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={17} aria-hidden="true" /> Mark available
                    </>
                  )}
                  {busyUnitId === selectedUnit.id ? ' Saving…' : ''}
                </button>
              )}

              {(selectedUnit.status === 'reserved' || selectedUnit.status === 'occupied') && (
                <>
                  <button type="button" className="adm-btn adm-btn-secondary adm-btn-wide" disabled title="Manage from Reservations or Customers">
                    <Wrench size={17} aria-hidden="true" /> Status is managed from Reservations / Customers
                  </button>
                  <p className="adm-hint">
                    This unit is {selectedUnit.status}. Its status changes automatically when the reservation or rental is managed in Reservations
                    or Customers.
                  </p>
                </>
              )}

              {selectedUnit.status !== 'archived' &&
                selectedUnit.status !== 'reserved' &&
                selectedUnit.status !== 'occupied' && (
                  <button
                    type="button"
                    className="adm-btn adm-btn-danger adm-btn-wide"
                    onClick={() => setArchiveTarget(selectedUnit)}
                  >
                    <Archive size={17} aria-hidden="true" /> Archive unit
                  </button>
                )}

              {(selectedUnit.status === 'archived' || selectedUnit.status === 'available' || selectedUnit.status === 'maintenance') && (
                <button
                  type="button"
                  className="adm-btn adm-btn-danger adm-btn-wide"
                  onClick={() => setDeleteTarget(selectedUnit)}
                >
                  <Trash2 size={17} aria-hidden="true" /> Delete permanently
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ---- Add / edit unit ---- */}
      <Modal
        open={formOpen}
        onClose={closeForm}
        title={editingUnit ? `Edit unit ${editingUnit.unitNumber}` : 'Add a storage unit'}
        subtitle={
          editingUnit
            ? 'Update the details below. The unit number is how customers and reservations refer to it.'
            : 'Add one real unit. You can import many at once with Import CSV instead.'
        }
        size="lg"
        footer={
          <>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={closeForm} disabled={formBusy}>
              Cancel
            </button>
            <button type="submit" className="adm-btn adm-btn-primary" form="unit-form" disabled={formBusy}>
              {formBusy ? 'Saving…' : editingUnit ? 'Save changes' : 'Add unit'}
            </button>
          </>
        }
      >
        <form id="unit-form" onSubmit={submitUnit} noValidate className="adm-stack">
          {editingTypeLocked && (
            <Notice tone="warn">
              This unit is {editingUnit.status}
              {editingUnit.customerName ? ` for ${editingUnit.customerName}` : ''}. Its status follows the reservation or rental, and its category
              and storage type can’t be changed until the reservation is canceled or the rental ends.
              {editingUnit.activeRental?.moveInDate ? ` Rental started ${formatDate(editingUnit.activeRental.moveInDate)}.` : ''}
              {editingUnit.activeReservation?.holdExpiresAt
                ? ` Hold expires ${formatDateTime(editingUnit.activeReservation.holdExpiresAt)}.`
                : ''}
            </Notice>
          )}
          {editingUnit?.status === 'archived' && (
            <Notice tone="info">Archived units are read-only and can’t be edited.</Notice>
          )}

          <div className="adm-form-grid">
            <Field label="Unit number" error={formErrors.unitNumber}>
              <input
                className="adm-input"
                value={form.unitNumber}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, unitNumber: e.target.value }))
                  setFormErrors((prev) => ({ ...prev, unitNumber: undefined }))
                }}
                placeholder="e.g. A-12"
                aria-invalid={Boolean(formErrors.unitNumber)}
                disabled={formBusy || editingUnit?.status === 'archived'}
                maxLength={40}
              />
            </Field>

            {!editingUnit && (
              <Field
                label="Status"
                hint="Choose “Maintenance” if this unit is not ready to rent yet."
                error={formErrors.status}
              >
                <select
                  className="adm-select"
                  value={form.status}
                  onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value }))}
                  aria-label="New unit status"
                  disabled={formBusy}
                >
                  <option value="available">Available</option>
                  <option value="maintenance">Maintenance</option>
                </select>
              </Field>
            )}

            <Field label="Category" error={formErrors.categoryId} hint={editingTypeLocked ? 'Locked while this unit is reserved or occupied.' : undefined}>
              <select
                className="adm-select"
                value={form.categoryId}
                onChange={handleFormCategoryChange}
                aria-invalid={Boolean(formErrors.categoryId)}
                disabled={formBusy || editingTypeLocked || editingUnit?.status === 'archived'}
                aria-label="Category"
              >
                <option value="">Choose a category</option>
                {formCategoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Storage type"
              error={formErrors.unitTypeId}
              hint={
                editingTypeLocked
                  ? 'Locked while this unit is reserved or occupied.'
                  : selectedFormType
                    ? `Types are filtered by the category you chose. Default size: ${selectedFormType.dims || '—'}`
                    : 'Choose a category first, then the type.'
              }
            >
              <select
                className="adm-select"
                value={form.unitTypeId}
                onChange={handleFormTypeChange}
                aria-invalid={Boolean(formErrors.unitTypeId)}
                disabled={formBusy || editingTypeLocked || editingUnit?.status === 'archived' || !form.categoryId}
                aria-label="Storage type"
              >
                <option value="">Choose a storage type</option>
                {formTypeOptions.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                    {type.dims ? ` · ${type.dims}` : ''}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Exact size"
              optional
              error={formErrors.exactSize}
              hint={
                selectedFormType?.dims
                  ? `Leave blank to use the type size (${selectedFormType.dims}).`
                  : 'Leave blank to use the storage type’s size.'
              }
            >
              <input
                className="adm-input"
                value={form.exactSize}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, exactSize: e.target.value }))
                  setFormErrors((prev) => ({ ...prev, exactSize: undefined }))
                }}
                placeholder={selectedFormType?.dims ? `e.g. ${selectedFormType.dims}` : 'e.g. 10 × 10'}
                aria-invalid={Boolean(formErrors.exactSize)}
                disabled={formBusy || editingUnit?.status === 'archived'}
                maxLength={80}
              />
            </Field>

            <div className="adm-form-grid" style={{ gap: 12 }}>
              <Field label="Width (ft)" optional error={formErrors.widthFt}>
                <input
                  className="adm-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={form.widthFt}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, widthFt: e.target.value }))
                    setFormErrors((prev) => ({ ...prev, widthFt: undefined }))
                  }}
                  placeholder={selectedFormType?.widthFt ?? 'e.g. 10'}
                  aria-invalid={Boolean(formErrors.widthFt)}
                  disabled={formBusy || editingUnit?.status === 'archived'}
                />
              </Field>
              <Field label="Depth (ft)" optional error={formErrors.depthFt}>
                <input
                  className="adm-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={form.depthFt}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, depthFt: e.target.value }))
                    setFormErrors((prev) => ({ ...prev, depthFt: undefined }))
                  }}
                  placeholder="e.g. 10"
                  aria-invalid={Boolean(formErrors.depthFt)}
                  disabled={formBusy || editingUnit?.status === 'archived'}
                />
              </Field>
            </div>

            <Field
              label="Monthly rent (USD)"
              optional
              error={formErrors.monthlyPrice}
              hint="Leave blank for “Call for pricing”. Enter 0 only if the unit is genuinely free."
            >
              <input
                className="adm-input"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={form.monthlyPrice}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, monthlyPrice: e.target.value }))
                  setFormErrors((prev) => ({ ...prev, monthlyPrice: undefined }))
                }}
                placeholder="e.g. 85.00"
                aria-invalid={Boolean(formErrors.monthlyPrice)}
                disabled={formBusy || editingUnit?.status === 'archived'}
              />
            </Field>

            <Field label="Notes" optional className="adm-span-2" error={formErrors.notes} hint="Private notes for you only — customers don’t see these.">
              <textarea
                className="adm-textarea"
                value={form.notes}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, notes: e.target.value }))
                  setFormErrors((prev) => ({ ...prev, notes: undefined }))
                }}
                placeholder="Anything to remember about this unit — access notes, condition, recent repairs…"
                aria-invalid={Boolean(formErrors.notes)}
                disabled={formBusy || editingUnit?.status === 'archived'}
                maxLength={2000}
              />
            </Field>
          </div>

          {(categories.length === 0 || unitTypes.length === 0) && (
            <Notice tone="warn">
              Categories and storage types need to be set up before a unit can be added. If this message stays, refresh the page and try again.
            </Notice>
          )}
        </form>
      </Modal>

      {/* ---- Import CSV ---- */}
      <Modal
        open={importOpen}
        onClose={closeImport}
        title="Import units from CSV"
        subtitle="Add up to 1,000 units at once. Nothing is imported until every row checks out — if there’s an error, fix it and try again."
        size="lg"
        footer={
          <>
            <button type="button" className="adm-btn adm-btn-secondary" onClick={closeImport} disabled={importBusy}>
              Cancel
            </button>
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              onClick={submitImport}
              disabled={!importReady || importBusy}
            >
              {importBusy ? 'Importing…' : importRows.length ? `Import ${importRows.length} ${importRows.length === 1 ? 'unit' : 'units'}` : 'Import units'}
            </button>
          </>
        }
      >
        <div className="adm-stack">
          <Notice tone="info">
            Use this header row: <span className="adm-mono">unit_number,category,type,size,width_ft,depth_ft,monthly_price_usd,status,notes</span>
            <br />
            Category can be the category ID, slug, or exact name. Type must match a storage type name (or its ID) exactly, ignoring capitalization.
            Leave status blank for “available”; only <strong>available</strong> and <strong>maintenance</strong> are accepted. Leave
            monthly_price_usd blank for “Call for pricing”.
          </Notice>

          <div className="adm-wrap">
            <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={downloadTemplate}>
              <Download size={15} aria-hidden="true" /> Download template
            </button>
            <span className="adm-hint">The template has one clearly marked EXAMPLE-1 row — replace or delete it before importing.</span>
          </div>

          <Field label="Choose a .csv file" hint="Or paste CSV text below instead. Your file stays in your browser until you tap Import.">
            <input
              type="file"
              className="adm-input"
              accept=".csv,text/csv,text/plain"
              onChange={handleImportFile}
              disabled={importBusy}
              aria-label="Choose a CSV file to import"
            />
          </Field>

          <Field label="Or paste CSV text">
            <textarea
              className="adm-textarea adm-mono"
              style={{ fontSize: 13, minHeight: 140 }}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={'unit_number,category,type,size,width_ft,depth_ft,monthly_price_usd,status,notes\nA-1,Indoor,Small,10 x 10,10,10,85.00,available,'}
              disabled={importBusy}
              aria-label="Paste CSV text to import"
              spellCheck={false}
            />
          </Field>

          {categories.length > 0 && (
            <p className="adm-hint">
              Categories in this facility: {categories.map((c) => c.name).join(', ')}. Types must belong to the category on the same row — pick
              exact type names from the “Add unit” form.
            </p>
          )}

          {hasCsv && importErrors.length > 0 && (
            <div className="adm-stack-sm">
              <Notice tone="error">
                Fix {importErrors.length} {importErrors.length === 1 ? 'problem' : 'problems'} below — nothing will be imported until every row is
                valid.
              </Notice>
              <div
                style={{
                  maxHeight: 200,
                  overflowY: 'auto',
                  border: '1px solid #efc0bc',
                  background: '#fff8f7',
                  borderRadius: 14,
                  padding: '12px 14px',
                }}
                role="alert"
                aria-label="Import problems"
              >
                {importErrors.map((message, index) => (
                  <p key={index} className="adm-small" style={{ color: '#8e191e', lineHeight: 1.55 }}>
                    {message}
                  </p>
                ))}
              </div>
              {importRows.length > 0 && (
                <p className="adm-hint">
                  {importRows.length} {importRows.length === 1 ? 'row looks' : 'rows look'} ready so far, but the whole import is blocked until all
                  errors are fixed.
                </p>
              )}
            </div>
          )}

          {importReady && (
            <Notice tone="success">
              {importRows.length} {importRows.length === 1 ? 'unit is' : 'units are'} ready to import. Tap “Import” below to add{' '}
              {importRows.length === 1 ? 'it' : 'them'} — this can’t be undone in bulk, so double-check the count first.
            </Notice>
          )}

          {!hasCsv && (
            <p className="adm-hint">No file chosen yet. Download the template if you’re not sure about the columns.</p>
          )}
        </div>
      </Modal>

      {/* ---- Archive confirm ---- */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={confirmArchive}
        busy={archiveBusy}
        title={archiveTarget ? `Archive unit ${archiveTarget.unitNumber}?` : 'Archive unit?'}
        message="This unit will be hidden from available units and normal lists. Its records are kept. You can still see it by turning on “Show archived” above. There is no restore option in this dashboard."
        confirmLabel="Archive unit"
        cancelLabel="Keep unit"
      />

      {/* ---- Delete confirm ---- */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        busy={deleteBusy}
        title={deleteTarget ? `Delete unit ${deleteTarget.unitNumber} permanently?` : 'Delete unit permanently?'}
        message="This cannot be undone. If this unit has any reservation or rental history, the delete will be refused and you’ll be asked to archive it instead to keep your records."
        confirmLabel="Delete permanently"
        cancelLabel="Keep unit"
      />
    </div>
  )
}
