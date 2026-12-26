"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Ambulance, CheckCircle2, ChevronDown, ClipboardList, Download, Filter, Pencil, PlusCircle, RefreshCw, Route, Save, Search, UsersRound, X, XCircle } from "lucide-react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Popover } from "radix-ui";
import { toast } from "sonner";
import {
  coordinationAgencies, coordinationCell, coordinationColumns, coordinationCsv,
  coordinationDestinations, coordinationNatures, coordinationStatuses, coordinationTotals,
  emptyCoordination, recordToCoordinationDraft, parseParticipatingVehicles, serializeParticipatingVehicles,
  toggleParticipatingVehicle, coordinationVehicleMatches,
  type CoordinationDraft, type CoordinationRecord, type CoordinationVehicle,
} from "@/lib/coordination-record";

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const blankFilters = { from: "", to: "", agency: "all", nature: "all", status: "all", search: "" };
const statusColumnIndex = coordinationColumns.findIndex(([, key]) => key === "success");
const patientsColumnIndex = coordinationColumns.findIndex(([, key]) => key === "ambulance_patients");
const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b, "ar"));

// A styled, accessible replacement for the browser's native datalist.
// Free text remains valid so new coordination agencies, destinations and natures
// can still be recorded without losing options that already exist in the archive.
function CoordinationChoice({ label, placeholder, value, options, onChange, required = false, disabled = false }: {
  label: string; placeholder: string; value: string; options: string[];
  onChange: (value: string) => void; required?: boolean; disabled?: boolean;
}) {
  const id = useId();
  return <div className="manual-coordination-choice">
    <label htmlFor={id}><span>{label}{required && <em> *</em>}</span></label>
    <Autocomplete.Root
      id={id} name={id} items={options} value={value} onValueChange={onChange}
      required={required} disabled={disabled} openOnInputClick locale="ar"
      filter={(option, query) => !query.trim() || options.includes(query) || option.toLocaleLowerCase("ar").includes(query.trim().toLocaleLowerCase("ar"))}>
      <Autocomplete.InputGroup className="manual-coordination-choice-control">
        <Autocomplete.Input id={id} placeholder={placeholder} autoComplete="off" />
        <Autocomplete.Trigger type="button" className="manual-coordination-choice-trigger" aria-label={`عرض خيارات ${label}`}>
          <ChevronDown aria-hidden="true" />
        </Autocomplete.Trigger>
      </Autocomplete.InputGroup>
      <Autocomplete.Portal>
        <Autocomplete.Positioner className="manual-coordination-choice-positioner" side="bottom" sideOffset={6} align="start" collisionPadding={12}>
          <Autocomplete.Popup className="manual-coordination-choice-popup" dir="rtl">
            <Autocomplete.Empty className="manual-coordination-choice-empty">لا توجد خيارات مطابقة. يمكنك إدخال قيمة جديدة.</Autocomplete.Empty>
            <Autocomplete.List className="manual-coordination-choice-list">
              {(option: string) => <Autocomplete.Item key={option} value={option} className="manual-coordination-choice-option">{option}</Autocomplete.Item>}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  </div>;
}

function ParticipatingVehicleChoice({ vehicles, value, onChange, disabled = false, loading = false }: {
  vehicles: CoordinationVehicle[]; value: string; onChange: (selected: string[]) => void; disabled?: boolean; loading?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const directory = useMemo(() => {
    const options = new Map<string, string>();
    for (const vehicle of vehicles) {
      const plate = String(vehicle.plate_number ?? "").trim();
      if (plate) options.set(plate, vehicle.center_name || "");
    }
    return options;
  }, [vehicles]);
  const knownPlates = useMemo(() => Array.from(directory.keys()), [directory]);
  const selected = useMemo(() => parseParticipatingVehicles(value, knownPlates), [value, knownPlates]);
  // Keep previously saved numbers available for editing even if the vehicle
  // has been removed from the current directory.
  const options = useMemo(() => Array.from(new Set([...knownPlates, ...selected])).sort((a, b) => a.localeCompare(b, "ar", { numeric: true })), [knownPlates, selected]);
  const visible = options.filter(plate => coordinationVehicleMatches(plate, directory.get(plate), search));
  const selectedSet = new Set(selected);
  const changeOpen = (next: boolean) => {
    if (next && disabled) return;
    setOpen(next);
    if (!next) setSearch("");
  };
  return <div className="manual-coordination-choice coordination-wide-field">
    <label htmlFor={id}>أرقام المركبات المشاركة</label>
    <Popover.Root open={open && !disabled} onOpenChange={changeOpen}>
      <Popover.Trigger id={id} type="button" disabled={disabled}
        className="manual-coordination-vehicle-trigger" title={selected.length ? selected.join(", ") : undefined}>
        <span className={selected.length ? "manual-coordination-selected-plates" : "manual-coordination-choice-placeholder"}>
          {selected.length ? selected.join(", ") : "اختر المركبات المشاركة"}
        </span>
        {selected.length > 0 && <span className="manual-coordination-vehicle-count">{selected.length}</span>}
        <ChevronDown aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content dir="rtl" align="start" sideOffset={6} collisionPadding={12}
          aria-label="اختيار المركبات المشاركة" className="manual-coordination-vehicle-popup">
          <div className="manual-coordination-vehicle-search">
            <Search aria-hidden="true" />
            <input type="search" aria-label="البحث عن مركبة" placeholder="ابحث برقم المركبة أو المركز…" value={search} onChange={event => setSearch(event.target.value)} autoComplete="off" />
          </div>
          <div className="manual-coordination-vehicle-list" role="group" aria-label="المركبات المتاحة للاختيار">
            {visible.map(plate => <label key={plate} className={`manual-coordination-vehicle-option${selectedSet.has(plate) ? " selected" : ""}`}>
              <input type="checkbox" checked={selectedSet.has(plate)} disabled={disabled || loading} onChange={() => onChange(toggleParticipatingVehicle(selected, plate))} />
              <span className="manual-coordination-vehicle-option-copy">
                <bdi dir="ltr">{plate}</bdi>
                {directory.get(plate) ? <small>{directory.get(plate)}</small> : !directory.has(plate) ? <small>رقم محفوظ في سجل سابق</small> : null}
              </span>
            </label>)}
            {!visible.length && <div className="manual-coordination-choice-empty">{loading ? "جارٍ تحميل المركبات…" : search.trim() ? "لا توجد مركبات مطابقة للبحث" : "لا توجد مركبات مسجلة في الدليل"}</div>}
          </div>
          <div className="manual-coordination-vehicle-footer">
            <span role="status">{selected.length} مركبة محددة</span>
            <Popover.Close type="button">تم</Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}

export default function ManualCoordinationView({ canManage }: { canManage: boolean }) {
  const [records, setRecords] = useState<CoordinationRecord[]>([]);
  const [vehicles, setVehicles] = useState<CoordinationVehicle[]>([]);
  const [filters, setFilters] = useState(blankFilters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<CoordinationDraft>(() => emptyCoordination(localToday()));
  const formRef = useRef<HTMLFormElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/coordinations", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "تعذر تحميل التنسيقات المستقلة");
      setRecords(payload.records || []);
      setVehicles(payload.vehicles || []);
    } catch (error) {
      setRecords([]);
      setLoadError(error instanceof Error ? error.message : "تعذر تحميل التنسيقات المستقلة");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (formOpen) formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [formOpen, editingId]);

  const agencies = useMemo(() => unique([...coordinationAgencies, ...records.map(row => String(row.coordinating_agency || ""))]), [records]);
  const destinations = useMemo(() => unique([...coordinationDestinations, ...records.map(row => String(row.destination || ""))]), [records]);
  const natures = useMemo(() => unique([...coordinationNatures, ...records.map(row => String(row.coordination_type || ""))]), [records]);
  const visibleRecords = useMemo(() => records.filter(row => {
    const date = String(row.coordination_date || "");
    const matchesSearch = !filters.search.trim() || Object.entries(row).some(([key, value]) => key !== "result_description" && String(value ?? "").toLowerCase().includes(filters.search.trim().toLowerCase()));
    return (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to) &&
      (filters.agency === "all" || row.coordinating_agency === filters.agency) &&
      (filters.nature === "all" || row.coordination_type === filters.nature) &&
      (filters.status === "all" || row.coordination_status === filters.status) && matchesSearch;
  }), [records, filters]);
  const totals = useMemo(() => coordinationTotals(visibleRecords), [visibleRecords]);
  const totalPages = Math.max(1, Math.ceil(visibleRecords.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const rows = visibleRecords.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const filter = (key: keyof typeof blankFilters, value: string) => {
    setFilters(previous => ({ ...previous, [key]: value }));
    setPage(1);
  };
  const change = (key: keyof CoordinationDraft, value: string) => setDraft(previous => ({ ...previous, [key]: value }));
  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setDraft(emptyCoordination(localToday()));
  };
  const add = () => { setEditingId(null); setDraft(emptyCoordination(localToday())); setFormOpen(true); };
  const edit = (row: CoordinationRecord) => {
    setEditingId(row.id);
    setDraft(recordToCoordinationDraft(row));
    setFormOpen(true);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canManage) return;
    setSaving(true);
    try {
      const response = await fetch("/api/coordinations", {
        method: editingId === null ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, id: editingId }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "تعذر حفظ التنسيق");
      toast.success(editingId === null ? "تم تسجيل التنسيق" : "تم حفظ تعديل التنسيق");
      // Show the saved record even when it was entered for an earlier day.
      setFilters({ ...blankFilters, from: draft.coordinationDate, to: draft.coordinationDate });
      setPage(1);
      closeForm();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ التنسيق");
    } finally {
      setSaving(false);
    }
  };
  const exportRows = () => {
    const url = URL.createObjectURL(new Blob([coordinationCsv(visibleRecords)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `coordinations-${localToday()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const field = (key: keyof CoordinationDraft, label: string, options?: { required?: boolean; type?: string; wide?: boolean }) => (
    <label className={options?.wide ? "coordination-wide-field" : undefined}>
      <span>{label}{options?.required && <em> *</em>}</span>
      <input type={options?.type || "text"} min={options?.type === "number" ? 0 : undefined}
        max={options?.type === "number" ? 2147483647 : undefined} step={options?.type === "number" ? 1 : undefined}
        required={options?.required} value={draft[key]} onChange={event => change(key, event.target.value)} />
    </label>
  );
  const textarea = (key: keyof CoordinationDraft, label: string, options?: { disabled?: boolean; placeholder?: string; fullWidth?: boolean }) => (
    <label className={options?.fullWidth ? "coordination-full-field" : "coordination-wide-field"}><span>{label}</span><textarea rows={2} value={draft[key]} disabled={options?.disabled} placeholder={options?.placeholder} onChange={event => change(key, event.target.value)} /></label>
  );

  return <div className="page-stack manual-coordination-page">
    <section className="panel manual-coordination-heading">
      <div className="panel-title"><div className="mini-icon"><Route /></div><div><h3>سجل التنسيقات المستقلة</h3><p>إدخال وعرض التنسيقات وفق النموذج المعتمد، دون إنشاء بلاغ إسعاف.</p></div></div>
      {canManage && !formOpen && <button type="button" className="primary" onClick={add}><PlusCircle /> إضافة تنسيق</button>}
    </section>

    {canManage && formOpen && <form ref={formRef} className="panel manual-coordination-form" onSubmit={save}>
      <div className="panel-title"><div className="mini-icon"><Pencil /></div><div><h3>{editingId === null ? "إضافة تنسيق جديد" : "تعديل التنسيق"}</h3><p>الحقول المميزة بالنجمة إجبارية</p></div></div>
      <fieldset disabled={saving} className="manual-coordination-fieldset">
        <h4>بيانات التنسيق</h4>
        <div className="manual-coordination-fields">
          {field("coordinationDate", "التاريخ", { required: true, type: "date" })}
          {field("requestDescription", "طلب التنسيق")}
          <CoordinationChoice label="جهة التنسيق" placeholder="اختر أو اكتب جهة التنسيق" value={draft.coordinatingAgency} options={agencies} onChange={value => change("coordinatingAgency", value)} required disabled={saving} />
          <CoordinationChoice label="الوجهة" placeholder="اختر أو اكتب الوجهة" value={draft.destination} options={destinations} onChange={value => change("destination", value)} disabled={saving} />
          {field("address", "العنوان")}
          {field("coordinates", "إحداثيات إن وجدت")}
          <CoordinationChoice label="طبيعة التنسيق" placeholder="اختر أو اكتب طبيعة التنسيق" value={draft.coordinationType} options={natures} onChange={value => change("coordinationType", value)} required disabled={saving} />
          <label><span>حالة التنسيق<em> *</em></span><select required value={draft.coordinationStatus} onChange={event => setDraft(previous => ({ ...previous, coordinationStatus: event.target.value, failureReason: event.target.value === "نجح" ? "" : previous.failureReason }))}><option value="">اختر الحالة</option>{coordinationStatuses.map(status => <option key={status}>{status}</option>)}</select></label>
          {textarea("failureReason", "سبب الفشل", { fullWidth: true, disabled: draft.coordinationStatus !== "فشل", placeholder: draft.coordinationStatus === "فشل" ? "أدخل سبب الفشل" : "يُفعّل عند اختيار حالة فشل" })}
        </div>
        <h4>الأعداد والمركبات المشاركة</h4>
        <div className="manual-coordination-fields">
          {field("ambulancePatients", "عدد المرضى", { type: "number" })}
          {field("ambulanceCompanions", "عدد المرافقين", { type: "number" })}
          {field("busPatients", "عدد المرضى المنقولين بالحافلة", { type: "number" })}
          {field("vehicleCount", "عدد السيارات", { type: "number" })}
          <ParticipatingVehicleChoice vehicles={vehicles} value={draft.participatingVehicles} disabled={saving} loading={loading}
            onChange={selected => setDraft(previous => ({ ...previous, participatingVehicles: serializeParticipatingVehicles(selected), vehicleCount: String(selected.length) }))} />
          {textarea("violation", "انتهاك إن وجد")}
          {textarea("notes", "ملاحظات")}
        </div>
        <div className="manual-coordination-actions">
          <button className="primary" type="submit"><Save /> {saving ? "جارٍ الحفظ…" : editingId === null ? "حفظ التنسيق" : "حفظ التعديل"}</button>
          <button className="ghost" type="button" onClick={closeForm}><X /> إلغاء</button>
        </div>
      </fieldset>
    </form>}

    <section className="panel coordination-filter manual-coordination-filter">
      <div className="panel-title"><div className="mini-icon"><Filter /></div><div><h3>فلاتر التنسيقات المستقلة</h3><p>الفترة والجهة والطبيعة والحالة</p></div></div>
      <div>
        <label>من تاريخ<input type="date" value={filters.from} max={filters.to || undefined} onChange={event => filter("from", event.target.value)} /></label>
        <label>إلى تاريخ<input type="date" value={filters.to} min={filters.from || undefined} onChange={event => filter("to", event.target.value)} /></label>
        <label>جهة التنسيق<select value={filters.agency} onChange={event => filter("agency", event.target.value)}><option value="all">جميع الجهات</option>{agencies.map(agency => <option key={agency}>{agency}</option>)}</select></label>
        <label>طبيعة التنسيق<select value={filters.nature} onChange={event => filter("nature", event.target.value)}><option value="all">جميع الأنواع</option>{natures.map(nature => <option key={nature}>{nature}</option>)}</select></label>
        <label>حالة التنسيق<select value={filters.status} onChange={event => filter("status", event.target.value)}><option value="all">جميع الحالات</option>{coordinationStatuses.map(status => <option key={status}>{status}</option>)}</select></label>
        <label>بحث<input type="search" placeholder="طلب، وجهة، مركبة…" value={filters.search} onChange={event => filter("search", event.target.value)} /></label>
        <button type="button" className="ghost" onClick={() => { setFilters(blankFilters); setPage(1); }}><X /> مسح الفلاتر</button>
        <button type="button" className="ghost" onClick={load} disabled={loading}><RefreshCw /> تحديث</button>
      </div>
    </section>
    <section className="report-metrics manual-coordination-metrics">
      <article><Route /><b>{visibleRecords.length}</b><span>التنسيقات</span></article>
      <article><CheckCircle2 /><b>{totals.success}</b><span>ناجحة</span></article>
      <article><XCircle /><b>{totals.failure}</b><span>فاشلة</span></article>
      <article><UsersRound /><b>{totals.patients}</b><span>المرضى</span></article>
      <article><Ambulance /><b>{totals.vehicles}</b><span>المركبات المشاركة</span></article>
    </section>
    <section className="panel table-panel manual-coordination-table">
      <div className="manual-coordination-heading">
        <div className="panel-title"><div className="mini-icon"><ClipboardList /></div><div><h3>سجل التنسيقات</h3><p>عرض {visibleRecords.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, visibleRecords.length)} من {visibleRecords.length} سجل</p></div></div>
        <button type="button" className="ghost" disabled={loading || !visibleRecords.length} onClick={exportRows}><Download /> تصدير Excel (CSV)</button>
      </div>
      <div className="table-wrap" tabIndex={0} aria-label="جدول التنسيقات المستقلة، قابل للتمرير أفقيًا">
        <table>
          <thead><tr>
            {coordinationColumns.slice(0, statusColumnIndex).map(([label, key]) => <th key={key} scope="col" rowSpan={2}>{label}</th>)}
            <th colSpan={2} scope="colgroup" className="coordination-status-group">حالة التنسيق</th>
            {coordinationColumns.slice(statusColumnIndex + 2).map(([label, key]) => <th key={key} scope="col" rowSpan={2}>{label}</th>)}
            {canManage && <th scope="col" rowSpan={2}>الإجراء</th>}
          </tr><tr><th scope="col">نجح</th><th scope="col">فشل</th></tr></thead>
          <tbody>
            {loading || loadError || !rows.length ? <tr><td colSpan={coordinationColumns.length + Number(canManage)}><div className="empty-state" role="status">{loading ? "جارٍ تحميل التنسيقات…" : loadError || "لا توجد تنسيقات ضمن الفلاتر الحالية"}</div></td></tr> :
              rows.map(row => <tr key={row.id}>
                {coordinationColumns.map(([, key]) => <td key={key} className={`coordination-cell-${key}`}>
                  {key === "success" || key === "failure" ? (coordinationCell(row, key) ? <span aria-label={key === "success" ? "نجح" : "فشل"} className={`manual-status ${key}`}>{key === "success" ? "✓" : "×"}</span> : "—") : coordinationCell(row, key) === "" ? "—" : coordinationCell(row, key)}
                </td>)}
                {canManage && <td><button className="table-icon-action" type="button" disabled={saving || formOpen} onClick={() => edit(row)}><Pencil /> تعديل</button></td>}
              </tr>)}
          </tbody>
          {!loading && !loadError && visibleRecords.length > 0 && <tfoot><tr>
            <th colSpan={patientsColumnIndex} scope="row">الإجمالي حسب الفلاتر</th>
            <td>{totals.patients}</td><td>{totals.companions}</td><td>{totals.busPatients}</td>
            <td>{totals.success}</td><td>{totals.failure}</td><td>—</td><td>{totals.vehicles}</td>
            <td colSpan={3 + Number(canManage)}>—</td>
          </tr></tfoot>}
        </table>
      </div>
      <div className="pagination">
        <label>عدد الصفوف<select value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}>{[10, 25, 50].map(size => <option key={size}>{size}</option>)}</select></label>
        <span>الصفحة {currentPage} من {totalPages}</span>
        <div><button type="button" className="ghost" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>السابق</button>
          {Array.from({ length: totalPages }, (_, index) => index + 1).slice(Math.max(0, currentPage - 3), currentPage + 2).map(number => <button type="button" className={number === currentPage ? "primary compact" : "ghost"} key={number} onClick={() => setPage(number)}>{number}</button>)}
          <button type="button" className="ghost" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>التالي</button></div>
      </div>
    </section>
  </div>;
}
