'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Search, Loader2, X, UserPlus } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/utils/format';
import { toast } from 'sonner';
import { LoadError } from '@/components/common/LoadError';
import { Pagination } from '@/components/common/Pagination';

/* ---------- Types ---------- */
interface Customer {
  id: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  totalSpent: number;
  totalOrders: number;
  lastOrderAt?: string | null;
}

interface PaginatedResponse {
  data: Customer[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/* ---------- Add Customer Modal ---------- */
interface AddCustomerModalProps {
  onClose: () => void;
  onCreated: () => void;
}

function AddCustomerModal({ onClose, onCreated }: AddCustomerModalProps) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim()) {
      setError('Vui lòng nhập họ tên khách hàng');
      return;
    }
    if (!phone.trim()) {
      setError('Vui lòng nhập số điện thoại');
      return;
    }

    setLoading(true);
    try {
      await apiFetch('/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          address: address.trim() || undefined,
        }),
      });

      // Clear form fields
      setFullName('');
      setPhone('');
      setEmail('');
      setAddress('');

      toast.success('Đã thêm khách hàng thành công');
      // Close modal and refresh list
      onCreated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể thêm khách hàng';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-4 border-b">
          <h3 className="font-bold text-lg">Thêm khách hàng mới</h3>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 rounded-lg"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 space-y-4" noValidate>
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
              {error}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Họ tên <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => { setFullName(e.target.value); setError(null); }}
              placeholder="Nhập họ tên khách hàng"
              className="w-full px-3 py-2.5 border rounded-lg focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Số điện thoại <span className="text-red-500">*</span>
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => { setPhone(e.target.value); setError(null); }}
              placeholder="Nhập số điện thoại"
              className="w-full px-3 py-2.5 border rounded-lg focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Nhập email (tùy chọn)"
              className="w-full px-3 py-2.5 border rounded-lg focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Địa chỉ</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Nhập địa chỉ (tùy chọn)"
              className="w-full px-3 py-2.5 border rounded-lg focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
            />
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-2.5 border rounded-lg text-sm font-medium hover:bg-orange-50/50 disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-lg text-sm font-medium hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              {loading ? 'Đang thêm...' : 'Thêm khách hàng'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- Page ---------- */
export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [meta, setMeta] = useState<PaginatedResponse['meta'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showAddModal, setShowAddModal] = useState(false);
  const latestRequest = useRef(0);

  const fetchCustomers = useCallback(async () => {
    // Replies can arrive out of order while typing or paging; only the last one counts.
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '50' });
      if (search) params.set('search', search);
      const res = await apiFetch<PaginatedResponse>(`/customers?${params.toString()}`);
      if (request !== latestRequest.current) return;
      setCustomers(res.data);
      setMeta(res.meta);
      setLoadError(null);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setLoadError(err instanceof Error ? err.message : 'Vui lòng thử lại');
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const handleCreated = () => {
    setShowAddModal(false);
    // New customers are listed first, so show page 1 (respecting current search)
    if (page === 1) fetchCustomers();
    else setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Khách hàng</h1>
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center gap-2 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 px-4 py-2 rounded-lg hover:from-[#F0561D] hover:to-[#FF813A] transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">Thêm khách hàng</span>
        </button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
        <input
          type="text"
          placeholder="Tìm theo tên, SĐT..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="w-full pl-10 pr-4 py-2.5 border rounded-lg bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
        />
        {searchInput && (
          <button
            onClick={() => setSearchInput('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : loadError ? (
          <LoadError title="Không tải được danh sách khách hàng" message={loadError} onRetry={fetchCustomers} />
        ) : customers.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            {search ? (
              <div className="space-y-3">
                <p>Không tìm thấy khách hàng với từ khóa &ldquo;{search}&rdquo;</p>
                <button
                  onClick={() => setShowAddModal(true)}
                  className="inline-flex items-center gap-2 text-[#FF6B35] hover:underline text-sm font-medium"
                >
                  <UserPlus className="h-4 w-4" />
                  Thêm khách hàng mới
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p>Chưa có khách hàng nào</p>
                <button
                  onClick={() => setShowAddModal(true)}
                  className="inline-flex items-center gap-2 text-[#FF6B35] hover:underline text-sm font-medium"
                >
                  <UserPlus className="h-4 w-4" />
                  Thêm khách hàng đầu tiên
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50/80 text-left text-xs uppercase tracking-wider text-gray-400">
                <th className="p-4 font-medium">Tên khách hàng</th>
                <th className="p-4 font-medium">SĐT</th>
                <th className="p-4 font-medium hidden md:table-cell">Email</th>
                <th className="p-4 font-medium text-right">Tổng mua</th>
                <th className="p-4 font-medium text-right hidden sm:table-cell">Số đơn</th>
                <th className="p-4 font-medium hidden lg:table-cell">Lần mua cuối</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id} className="border-t hover:bg-orange-50/50 cursor-pointer">
                  <td className="p-4 font-medium">{customer.fullName}</td>
                  <td className="p-4 text-gray-500">{customer.phone ?? '-'}</td>
                  <td className="p-4 text-gray-500 hidden md:table-cell">
                    {customer.email ?? '-'}
                  </td>
                  <td className="p-4 text-right font-medium">
                    {formatCurrency(Number(customer.totalSpent))}
                  </td>
                  <td className="p-4 text-right hidden sm:table-cell">{customer.totalOrders}</td>
                  <td className="p-4 text-gray-500 hidden lg:table-cell">
                    {customer.lastOrderAt ? formatDate(customer.lastOrderAt) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        {!loading && !loadError && meta && <Pagination meta={meta} onPageChange={setPage} />}
      </div>

      {showAddModal && (
        <AddCustomerModal onClose={() => setShowAddModal(false)} onCreated={handleCreated} />
      )}
    </div>
  );
}
