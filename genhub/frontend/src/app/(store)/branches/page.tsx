'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, MapPin, Plus, Store } from 'lucide-react';
import { toast } from 'sonner';
import { LoadError } from '@/components/common/LoadError';
import { apiFetch } from '@/lib/api';
import { switchBranch, type Branch } from '@/lib/branches';
import { useAuthStore } from '@/lib/stores/auth.store';
import { formatCurrency } from '@/lib/utils/format';

interface BranchSummary extends Branch {
  revenue: number;
  orders: number;
  lowStockCount: number;
  openShifts: number;
}

interface BranchReport {
  from: string;
  to: string;
  totals: { revenue: number; orders: number };
  branches: BranchSummary[];
}

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
const quantityFormat = new Intl.NumberFormat('vi-VN');
const fieldClass = 'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-100';
const primaryButton = 'inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#FF6B35] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F0561D] disabled:opacity-50';

export default function BranchesPage() {
  const activeId = useAuthStore((state) => state.user?.store.id);
  const [from, setFrom] = useState(() => dateFormat.format(new Date()));
  const [to, setTo] = useState(from);
  const [range, setRange] = useState({ from, to });
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState<BranchReport | null>(null);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams(range);
    void apiFetch<BranchReport>(`/reports/branches?${query}`)
      .then((data) => {
        if (current) setReport(data);
      })
      .catch((cause: unknown) => {
        if (current) {
          setError(cause instanceof Error ? cause.message : 'Vui lòng thử lại.');
        }
      });
    return () => { current = false; };
  }, [range, revision]);

  const reload = () => {
    setError('');
    setReport(null);
    setRevision((value) => value + 1);
  };

  const applyRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setReport(null);
    setRange({ from, to });
  };

  const createBranch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setSaveError('');
    try {
      await apiFetch<Branch>('/auth/branches', {
        method: 'POST',
        body: JSON.stringify({
          name: String(fields.get('name')).trim(),
          address: String(fields.get('address')).trim() || undefined,
          phone: String(fields.get('phone')).trim() || undefined,
        }),
      });
      setShowForm(false);
      toast.success('Đã tạo chi nhánh');
      reload();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'Không tạo được chi nhánh.');
    } finally {
      setSaving(false);
    }
  };

  const openBranch = (id: string) => {
    try {
      switchBranch(id);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Không mở được chi nhánh.');
    }
  };

  const overview = report && [
    { label: 'Doanh thu', value: formatCurrency(report.totals.revenue) },
    { label: 'Đơn hoàn tất', value: quantityFormat.format(report.totals.orders) },
    { label: 'Mặt hàng sắp hết', value: quantityFormat.format(report.branches.reduce((total, branch) => total + branch.lowStockCount, 0)) },
    { label: 'Ca đang mở', value: quantityFormat.format(report.branches.reduce((total, branch) => total + branch.openShifts, 0)) },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Tổng quan chuỗi cửa hàng</h1>
          {report && <p className="mt-1 text-sm text-gray-500">{report.branches.length} cửa hàng</p>}
        </div>
        <button
          type="button"
          onClick={() => { setSaveError(''); setShowForm((value) => !value); }}
          aria-expanded={showForm}
          className={primaryButton}
        >
          <Plus className="h-4 w-4" /> Thêm chi nhánh
        </button>
      </header>

      {showForm && (
        <form onSubmit={createBranch} className="space-y-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm font-medium text-gray-700">
              Tên chi nhánh
              <input className={fieldClass} name="name" required maxLength={255} />
            </label>
            <label className="space-y-1 text-sm font-medium text-gray-700">
              Địa chỉ
              <input className={fieldClass} name="address" maxLength={500} />
            </label>
            <label className="space-y-1 text-sm font-medium text-gray-700">
              Điện thoại
              <input className={fieldClass} type="tel" name="phone" maxLength={20} />
            </label>
          </div>
          {saveError && <p role="alert" className="text-sm text-red-600">{saveError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} disabled={saving} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-700">Hủy</button>
            <button type="submit" className={primaryButton} disabled={saving}>{saving ? 'Đang tạo…' : 'Tạo chi nhánh'}</button>
          </div>
        </form>
      )}

      <form onSubmit={applyRange} className="flex flex-wrap items-end gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <label className="flex-1 space-y-1 text-sm font-medium text-gray-700 sm:max-w-46">
          Từ ngày
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className={fieldClass} required />
        </label>
        <label className="flex-1 space-y-1 text-sm font-medium text-gray-700 sm:max-w-46">
          Đến ngày
          <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className={fieldClass} required />
        </label>
        <button type="submit" className={primaryButton}>Xem báo cáo</button>
      </form>

      {error ? (
        <LoadError title="Không tải được báo cáo chuỗi" message={error} onRetry={reload} />
      ) : !report ? (
        <div role="status" className="flex items-center justify-center gap-2 py-14 text-sm text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin text-[#FF6B35]" /> Đang tải báo cáo…
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {overview?.map(({ label, value }) => (
              <div key={label} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <dt className="text-sm text-gray-600">{label}</dt>
                <dd className="mt-2 text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{value}</dd>
              </div>
            ))}
          </dl>
          <section aria-label="Các cửa hàng" className="grid gap-3 md:grid-cols-2">
            {report.branches.map((branch) => (
              <article key={branch.id} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                <div className="flex items-start gap-3">
                  <div className="rounded-xl bg-orange-50 p-2.5 text-orange-600"><Store className="h-5 w-5" /></div>
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words font-semibold text-gray-900">{branch.name}</h2>
                    {branch.address && <p className="mt-1 flex gap-1.5 text-sm text-gray-500"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />{branch.address}</p>}
                  </div>
                  {branch.id === activeId && <span className="shrink-0 text-xs font-semibold text-orange-700">Đang mở</span>}
                </div>
                <dl className="my-4 grid grid-cols-2 gap-x-3 gap-y-3 border-y border-gray-100 py-3 text-sm">
                  <div><dt className="text-gray-500">Doanh thu</dt><dd className="font-semibold tabular-nums">{formatCurrency(branch.revenue)}</dd></div>
                  <div><dt className="text-gray-500">Đơn hoàn tất</dt><dd className="font-semibold tabular-nums">{quantityFormat.format(branch.orders)}</dd></div>
                  <div><dt className="text-gray-500">Mặt hàng sắp hết</dt><dd className="font-semibold tabular-nums">{quantityFormat.format(branch.lowStockCount)}</dd></div>
                  <div><dt className="text-gray-500">Ca đang mở</dt><dd className="font-semibold tabular-nums">{quantityFormat.format(branch.openShifts)}</dd></div>
                </dl>
                <button type="button" onClick={() => openBranch(branch.id)} className="text-sm font-semibold text-orange-700 hover:underline">
                  Vào cửa hàng <span className="sr-only">{branch.name}</span>
                </button>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
