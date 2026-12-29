'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch } from '@/lib/api';
import { isOwner } from '@/lib/permissions';
import { useAuthStore } from '@/lib/stores/auth.store';
import { formatCurrency } from '@/lib/utils/format';
import { AlertTriangle, Loader2, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { LoadError } from '@/components/common/LoadError';
import { Pagination } from '@/components/common/Pagination';

interface Product {
  id: string;
  name: string;
  sku: string;
  costPrice?: number;
}

interface Variant {
  id: string;
  name: string;
  sku?: string;
}

interface InventoryItem {
  id: string;
  quantity: number;
  lowStockAlert: number;
  product: Product;
  variant?: Variant | null;
}

interface PaginatedInventory {
  data: InventoryItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export default function InventoryPage() {
  const canAdjust = isOwner(useAuthStore((s) => s.user));
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [meta, setMeta] = useState<PaginatedInventory['meta'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const latestRequest = useRef(0);
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [newQuantity, setNewQuantity] = useState('');
  const [adjustmentNote, setAdjustmentNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchInventory = useCallback(async () => {
    // Replies can arrive out of order while typing or paging; only the last one counts.
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '50' });
      if (search) params.set('search', search);
      const res = await apiFetch<PaginatedInventory>(`/inventory?${params.toString()}`);
      if (request !== latestRequest.current) return;
      setItems(res.data);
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
    fetchInventory();
  }, [fetchInventory]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const openAdjustModal = (item: InventoryItem) => {
    setSelectedItem(item);
    setNewQuantity(String(item.quantity));
    setAdjustmentNote('');
    setFormError(null);
  };

  const closeAdjustModal = () => {
    setSelectedItem(null);
    setNewQuantity('');
    setAdjustmentNote('');
  };

  const handleSaveAdjustment = async () => {
    if (!selectedItem) return;
    if (!/^\d+$/.test(newQuantity)) {
      setFormError('Vui lòng nhập số lượng mới là số nguyên từ 0 trở lên');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await apiFetch('/inventory/adjustment', {
        method: 'POST',
        body: JSON.stringify({
          productId: selectedItem.product.id,
          variantId: selectedItem.variant?.id,
          newQuantity: Number(newQuantity),
          expectedQuantity: selectedItem.quantity,
          notes: adjustmentNote || 'Điều chỉnh tồn kho thủ công',
        }),
      });
      toast.success('Cập nhật tồn kho thành công');
      closeAdjustModal();
      fetchInventory();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể cập nhật tồn kho');
      // Re-read after any failure: on 409 the stock changed, and a lost reply may hide a save that worked.
      const product = await apiFetch<{ inventory: { id: string; quantity: number }[] }>(
        `/products/${selectedItem.product.id}`,
      ).catch(() => null);
      const current = product?.inventory.find((row) => row.id === selectedItem.id)?.quantity;
      if (current !== undefined && current !== selectedItem.quantity) {
        setSelectedItem({ ...selectedItem, quantity: current });
        setNewQuantity(String(current));
        fetchInventory();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Kho hàng</h1>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
        <input
          type="text"
          aria-label="Tìm trong kho"
          placeholder="Tìm theo tên, SKU, mã vạch..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="w-full pl-10 pr-10 py-2.5 border rounded-lg bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
        />
        {searchInput && (
          <button
            onClick={() => setSearchInput('')}
            aria-label="Xóa từ khóa"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-400">
            <Loader2 className="h-6 w-6 animate-spin mr-2" />
            <span>Đang tải...</span>
          </div>
        ) : loadError ? (
          <LoadError title="Không tải được kho hàng" message={loadError} onRetry={fetchInventory} />
        ) : items.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            {search ? `Không tìm thấy sản phẩm với từ khóa “${search}”` : 'Chưa có dữ liệu kho hàng'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 text-left text-xs uppercase tracking-wider text-gray-400">
                  <th className="p-4 font-medium">Sản phẩm</th>
                  <th className="p-4 font-medium">SKU</th>
                  <th className="p-4 font-medium text-right">Tồn kho</th>
                  <th className="p-4 font-medium text-right hidden sm:table-cell">Ngưỡng cảnh báo</th>
                  <th className="p-4 font-medium text-right hidden md:table-cell">Giá vốn</th>
                  <th className="p-4 font-medium">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const isLow = item.quantity <= item.lowStockAlert;
                  const sku = item.variant?.sku ?? item.product.sku;
                  const name = item.variant
                    ? `${item.product.name} - ${item.variant.name}`
                    : item.product.name;
                  const costPrice = Number(item.product.costPrice ?? 0);

                  return (
                    <tr
                      key={item.id}
                      className={`border-t ${canAdjust ? 'cursor-pointer hover:bg-orange-50/50' : ''} ${isLow ? 'bg-red-50' : ''}`}
                      onClick={canAdjust ? () => openAdjustModal(item) : undefined}
                    >
                      <td className="p-4 font-medium">{name}</td>
                      <td className="p-4 text-gray-500">{sku}</td>
                      <td className={`p-4 text-right font-bold ${isLow ? 'text-red-600' : ''}`}>
                        {item.quantity}
                      </td>
                      <td className="p-4 text-right text-gray-500 hidden sm:table-cell">
                        {item.lowStockAlert}
                      </td>
                      <td className="p-4 text-right text-gray-500 hidden md:table-cell">
                        {costPrice > 0 ? formatCurrency(costPrice) : '—'}
                      </td>
                      <td className="p-4">
                        {isLow ? (
                          <span className="inline-flex items-center gap-1 text-red-600 text-xs font-medium">
                            <AlertTriangle className="h-3 w-3" /> Sắp hết
                          </span>
                        ) : (
                          <span className="text-green-600 text-xs font-medium">Đủ hàng</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && !loadError && meta && <Pagination meta={meta} onPageChange={setPage} />}
      </div>

      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b p-5">
              <h2 className="text-lg font-bold">Chỉnh sửa tồn kho</h2>
              <button
                onClick={closeAdjustModal}
                disabled={saving}
                aria-label="Đóng"
                className="rounded-lg p-1.5 hover:bg-gray-100 disabled:opacity-50"
              >
                <span className="text-gray-500">✕</span>
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <p className="text-sm text-gray-500">Sản phẩm</p>
                <p className="font-medium">
                  {selectedItem.variant
                    ? `${selectedItem.product.name} - ${selectedItem.variant.name}`
                    : selectedItem.product.name}
                </p>
                <p className="mt-1 text-sm text-gray-500">
                  Tồn kho hiện tại: <span className="font-bold text-gray-900">{selectedItem.quantity}</span>
                </p>
              </div>

              {formError && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600">
                  {formError}
                </div>
              )}

              <div>
                <label htmlFor="new-quantity" className="mb-1 block text-sm font-medium text-gray-700">
                  Số lượng mới
                </label>
                <input
                  id="new-quantity"
                  type="number"
                  min="0"
                  value={newQuantity}
                  onChange={(e) => setNewQuantity(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B35]/50"
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Ghi chú</label>
                <textarea
                  value={adjustmentNote}
                  onChange={(e) => setAdjustmentNote(e.target.value)}
                  rows={3}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B35]/50"
                  placeholder="Ví dụ: kiểm kho cuối ngày"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeAdjustModal}
                  disabled={saving}
                  className="flex-1 rounded-xl border border-gray-300 py-2.5 text-sm font-medium text-gray-700 hover:bg-orange-50/50 disabled:opacity-60"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveAdjustment}
                  disabled={saving}
                  className="flex-1 rounded-xl bg-[#FF6B35] py-2.5 text-sm font-medium text-white hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-60"
                >
                  {saving ? 'Đang lưu...' : 'Lưu tồn kho'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
