'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus,
  Search,
  Loader2,
  X,
  ScanText,
  Camera,
  Trash2,
  Tags,
  Pencil,
  Check,
} from 'lucide-react';
import { ApiError, apiFetch, resolveAssetUrl } from '@/lib/api';
import { useAuthStore } from '@/lib/stores/auth.store';
import { hasPermission, isOwner } from '@/lib/permissions';
import { formatCurrency } from '@/lib/utils/format';
import { toast } from 'sonner';
import { LoadError } from '@/components/common/LoadError';
import { Pagination } from '@/components/common/Pagination';

/* ---------- Types ---------- */
interface Category {
  id: string;
  name: string;
  slug: string;
  sortOrder?: number;
  children?: Category[];
  _count?: { products: number };
}

interface Product {
  id: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  categoryId?: string | null;
  price: number | string;
  costPrice?: number | string | null;
  unit?: string | null;
  status: string;
  hasVariants?: boolean;
  variants?: {
    id: string;
    name: string;
    sku?: string | null;
    barcode?: string | null;
    price: number | string;
    costPrice?: number | string | null;
    isActive?: boolean;
  }[];
  category?: { name: string } | null;
  inventory?: { id: string; quantity: number; variantId?: string | null }[];
  images?: { url: string }[];
}

interface ProductMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface ProductsResponse {
  data: Product[];
  meta: ProductMeta;
}

interface ProductFormData {
  name: string;
  sku: string;
  barcode: string;
  categoryId: string;
  price: string;
  costPrice: string;
  unit: string;
  initialQuantity: string;
  status: 'active' | 'inactive';
}

interface VariantFormRow {
  id?: string;
  name: string;
  sku: string;
  barcode: string;
  price: string;
  costPrice: string;
  initialQuantity: string;
}

const emptyVariantRow: VariantFormRow = {
  name: '',
  sku: '',
  barcode: '',
  price: '',
  costPrice: '',
  initialQuantity: '0',
};

const defaultForm: ProductFormData = {
  name: '',
  sku: '',
  barcode: '',
  categoryId: '',
  price: '',
  costPrice: '',
  unit: 'cái',
  initialQuantity: '0',
  status: 'active',
};

/* ---------- OCR scan ---------- */
interface OcrCandidate {
  name: string;
  price: number | null;
}

interface OcrScanResult {
  rawText: string;
  lines: string[];
  candidates: OcrCandidate[];
}

async function ocrScanImage(file: File): Promise<OcrScanResult> {
  const formData = new FormData();
  formData.append('image', file);
  return apiFetch<OcrScanResult>('/products/ocr-scan', {
    method: 'POST',
    body: formData,
  });
}

/* ---------- Helpers ---------- */
function getStock(product: Product): number {
  if (!product.inventory?.length) return 0;
  return product.inventory.reduce((sum, inv) => sum + inv.quantity, 0);
}

function flattenCategories(categories: Category[]): Category[] {
  return categories.flatMap((category) => [
    category,
    ...flattenCategories(category.children ?? []),
  ]);
}

// Input type="number" đọc "150.000" thành 150, nên giá và số lượng nhập dạng chữ rồi đọc tại đây.
// Tối đa 9 chữ số: dài hơn là mã vạch quét nhầm vào ô giá.
function parseWholeNumber(text: string): number | null {
  const value = text.trim();
  if (!/^(?:\d{1,9}|[1-9]\d{0,2}([., ])\d{3}(?:\1\d{3})?)$/.test(value)) return null;
  return Number(value.replace(/[., ]/g, ''));
}

const PRICE_ERROR = 'Giá bán phải là số lớn hơn 0 (VD: 150.000)';
const COST_ERROR = 'Giá vốn không hợp lệ (VD: 120.000)';
const QUANTITY_ERROR = 'Tồn kho phải là số nguyên từ 0 trở lên';

function validatePrices(form: ProductFormData) {
  const errors: Partial<Record<keyof ProductFormData, string>> = {};
  if (!parseWholeNumber(form.price)) errors.price = PRICE_ERROR;
  if (form.costPrice.trim() && parseWholeNumber(form.costPrice) === null) {
    errors.costPrice = COST_ERROR;
  }
  return errors;
}

function errorMessage(err: unknown, fallback: string) {
  // status 0 = không nhận được trả lời: máy chủ có thể đã lưu rồi, thử lại ngay dễ tạo trùng
  if (err instanceof ApiError && err.status === 0) {
    return 'Mất kết nối, chưa rõ máy chủ đã lưu hay chưa. Kiểm tra danh sách trước khi thử lại.';
  }
  return err instanceof Error ? err.message : fallback;
}

// Máy quét mã vạch gửi kèm phím Enter, không để nó lưu form khi đang nhập dở
function ignoreScannerEnter(event: React.KeyboardEvent) {
  if (event.key === 'Enter') event.preventDefault();
}

/* ---------- Variant rows ---------- */
function isBlankVariantRow(row: VariantFormRow) {
  return (
    !row.id &&
    ![row.name, row.sku, row.barcode, row.price, row.costPrice].some((value) => value.trim()) &&
    ['', '0'].includes(row.initialQuantity.trim())
  );
}

function validateVariantRows(rows: VariantFormRow[]): string | null {
  if (rows.length === 0) return 'Cần ít nhất 1 phân loại (VD: 1m8 x 2m - Gỗ sồi - Đỏ)';
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) return 'Có phân loại chưa nhập tên';
    if (!parseWholeNumber(row.price)) return `${name}: ${PRICE_ERROR}`;
    if (row.costPrice.trim() && parseWholeNumber(row.costPrice) === null) {
      return `${name}: ${COST_ERROR}`;
    }
    // Tồn của phân loại đã có được kiểm tra khi so với số đã tải
    if (!row.id && row.initialQuantity.trim() && parseWholeNumber(row.initialQuantity) === null) {
      return `${name}: ${QUANTITY_ERROR}`;
    }
  }
  return null;
}

function toVariantPayload(row: VariantFormRow) {
  return {
    ...(row.id
      ? { id: row.id }
      : { initialQuantity: parseWholeNumber(row.initialQuantity) ?? 0 }),
    name: row.name.trim(),
    sku: row.sku.trim() || null,
    barcode: row.barcode.trim() || null,
    price: parseWholeNumber(row.price),
    costPrice: parseWholeNumber(row.costPrice),
  };
}

const variantFields = [
  { field: 'price', label: 'Giá bán (đ)', numeric: true },
  { field: 'costPrice', label: 'Giá vốn (đ)', numeric: true },
  { field: 'initialQuantity', label: 'Tồn kho', numeric: true },
  { field: 'sku', label: 'SKU', numeric: false },
  { field: 'barcode', label: 'Barcode', numeric: false },
] as const;

interface VariantRowsEditorProps {
  rows: VariantFormRow[];
  onChange: (rows: VariantFormRow[]) => void;
  error: string | null;
  isStockLocked?: (row: VariantFormRow) => boolean;
}

function VariantRowsEditor({ rows, onChange, error, isStockLocked }: VariantRowsEditorProps) {
  const inputClass =
    'w-full px-2 py-1.5 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none disabled:bg-gray-100 disabled:text-gray-500';
  const setRow = (index: number, patch: Partial<VariantFormRow>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3">
      {rows.map((row, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-gray-200 bg-white p-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={row.name}
              onChange={(e) => setRow(i, { name: e.target.value })}
              placeholder="VD: 1m8 x 2m - Gỗ sồi - Đỏ"
              aria-label="Tên phân loại"
              className={inputClass}
            />
            {!row.id && (
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
                disabled={rows.length === 1}
                className="p-1 text-gray-400 hover:text-red-500 disabled:opacity-30"
                aria-label="Xóa phân loại"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {variantFields.map(({ field, label, numeric }) => (
              <label
                key={field}
                className={`text-xs font-medium text-gray-500 ${field === 'barcode' ? 'col-span-2' : ''}`}
              >
                {label}
                <input
                  type="text"
                  inputMode={numeric ? 'numeric' : undefined}
                  value={row[field]}
                  onChange={(e) => setRow(i, { [field]: e.target.value })}
                  onKeyDown={numeric ? undefined : ignoreScannerEnter}
                  disabled={field === 'initialQuantity' && isStockLocked?.(row)}
                  className={`mt-0.5 font-normal text-gray-900 ${inputClass}`}
                />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, { ...emptyVariantRow }])}
        className="flex items-center gap-1 text-sm font-medium text-[#FF6B35] hover:underline"
      >
        <Plus className="h-4 w-4" /> Thêm phân loại
      </button>
      {error && <p className="text-red-500 text-xs">{error}</p>}
    </div>
  );
}

/* ---------- Add Product Modal ---------- */
interface AddProductModalProps {
  categories: Category[];
  onClose: () => void;
  onSuccess: () => void;
}

function AddProductModal({ categories, onClose, onSuccess }: AddProductModalProps) {
  const [form, setForm] = useState<ProductFormData>(defaultForm);
  const [errors, setErrors] = useState<Partial<Record<keyof ProductFormData, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [hasVariants, setHasVariants] = useState(false);
  const [variantRows, setVariantRows] = useState<VariantFormRow[]>([{ ...emptyVariantRow }]);
  const [variantError, setVariantError] = useState<string | null>(null);

  const handleOcrScan = async () => {
    if (!selectedImage) return;
    setScanning(true);
    try {
      const result = await ocrScanImage(selectedImage);
      const best = result.candidates.find((c) => c.name) ?? result.candidates[0];
      if (!best) {
        toast.error('Không nhận diện được chữ trong ảnh. Thử chụp gần và rõ hơn.');
        return;
      }
      setForm((prev) => ({
        ...prev,
        name: best.name || prev.name,
        price: best.price !== null ? String(best.price) : prev.price,
      }));
      toast.success('Đã điền thông tin từ ảnh — kiểm tra lại trước khi lưu');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Quét ảnh thất bại');
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const set = (field: keyof ProductFormData, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const validate = (): boolean => {
    const newErrors: Partial<Record<keyof ProductFormData, string>> = {};
    if (!form.name.trim()) newErrors.name = 'Tên sản phẩm không được để trống';

    if (hasVariants) {
      const rowError = validateVariantRows(variantRows.filter((r) => !isBlankVariantRow(r)));
      setVariantError(rowError);
      setErrors(newErrors);
      return !rowError && Object.keys(newErrors).length === 0;
    }

    Object.assign(newErrors, validatePrices(form));
    if (form.initialQuantity.trim() && parseWholeNumber(form.initialQuantity) === null) {
      newErrors.initialQuantity = QUANTITY_ERROR;
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setSelectedImage(file);

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        unit: form.unit.trim() || 'cái',
        status: form.status,
      };
      if (form.sku.trim()) payload.sku = form.sku.trim();
      if (form.barcode.trim()) payload.barcode = form.barcode.trim();
      if (form.categoryId) payload.categoryId = form.categoryId;

      if (hasVariants) {
        const variants = variantRows.filter((r) => !isBlankVariantRow(r)).map(toVariantPayload);
        payload.hasVariants = true;
        payload.variants = variants;
        // Giá gốc = giá phân loại rẻ nhất để hiển thị "Từ ..." ở POS
        payload.price = Math.min(...variants.map((v) => Number(v.price)));
      } else {
        payload.price = parseWholeNumber(form.price);
        payload.initialQuantity = parseWholeNumber(form.initialQuantity) ?? 0;
        if (form.costPrice.trim()) payload.costPrice = parseWholeNumber(form.costPrice);
      }

      const product = await apiFetch<Product>('/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (selectedImage) {
        const formData = new FormData();
        formData.append('image', selectedImage);

        try {
          await apiFetch(`/products/${product.id}/images`, {
            method: 'POST',
            body: formData,
          });
        } catch (uploadErr) {
          toast.error(
            uploadErr instanceof Error
              ? `Sản phẩm đã tạo nhưng tải ảnh thất bại: ${uploadErr.message}`
              : 'Sản phẩm đã tạo nhưng tải ảnh thất bại',
          );
          onSuccess();
          onClose();
          return;
        }
      }

      toast.success('Thêm sản phẩm thành công!');
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, 'Không thể thêm sản phẩm'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={submitting ? undefined : onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b">
          <h2 className="text-lg font-bold">Thêm sản phẩm mới</h2>
          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Name */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Tên sản phẩm <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Nhập tên sản phẩm"
              className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                errors.name ? 'border-red-400' : 'border-gray-300'
              }`}
            />
            {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
          </div>

          {/* SKU & Barcode */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">SKU</label>
              <input
                type="text"
                value={form.sku}
                onChange={(e) => set('sku', e.target.value)}
                placeholder="Mã SKU"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Barcode</label>
              <input
                type="text"
                value={form.barcode}
                onChange={(e) => set('barcode', e.target.value)}
                onKeyDown={ignoreScannerEnter}
                placeholder="Mã barcode"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
              />
            </div>
          </div>

          {/* Category */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Danh mục</label>
            <select
              value={form.categoryId}
              onChange={(e) => set('categoryId', e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
            >
              <option value="">-- Chọn danh mục --</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Variant toggle */}
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={hasVariants}
              onChange={(e) => {
                setHasVariants(e.target.checked);
                setVariantError(null);
              }}
              className="rounded accent-[#FF6B35]"
            />
            Sản phẩm có nhiều phân loại (màu sắc, size, kích cỡ...)
          </label>

          {hasVariants ? (
            <VariantRowsEditor
              rows={variantRows}
              onChange={(rows) => {
                setVariantRows(rows);
                setVariantError(null);
              }}
              error={variantError}
            />
          ) : (
            /* Price & Cost Price */
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Giá bán (đ) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.price}
                  onChange={(e) => set('price', e.target.value)}
                  placeholder="0"
                  className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                    errors.price ? 'border-red-400' : 'border-gray-300'
                  }`}
                />
                {errors.price && <p className="text-red-500 text-xs mt-1">{errors.price}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Giá vốn (đ)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.costPrice}
                  onChange={(e) => set('costPrice', e.target.value)}
                  placeholder="0"
                  className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                    errors.costPrice ? 'border-red-400' : 'border-gray-300'
                  }`}
                />
                {errors.costPrice && <p className="text-red-500 text-xs mt-1">{errors.costPrice}</p>}
              </div>
            </div>
          )}

          {/* Unit & Initial Quantity */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Đơn vị tính</label>
              <input
                type="text"
                value={form.unit}
                onChange={(e) => set('unit', e.target.value)}
                placeholder="cái"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
              />
            </div>
            {!hasVariants && (
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tồn kho ban đầu</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.initialQuantity}
                  onChange={(e) => set('initialQuantity', e.target.value)}
                  placeholder="0"
                  className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                    errors.initialQuantity ? 'border-red-400' : 'border-gray-300'
                  }`}
                />
                {errors.initialQuantity && (
                  <p className="text-red-500 text-xs mt-1">{errors.initialQuantity}</p>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Hình ảnh sản phẩm</label>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center hover:border-[#FF6B35] hover:bg-orange-50 transition-colors">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Xem trước ảnh sản phẩm"
                  className="mb-3 h-28 w-28 rounded-xl object-cover shadow-sm"
                />
              ) : (
                <div className="mb-3 flex h-28 w-28 items-center justify-center rounded-xl bg-white text-sm text-gray-400">
                  Chưa có ảnh
                </div>
              )}
              <span className="text-sm font-medium text-gray-700">
                Chọn ảnh hoặc chụp từ điện thoại
              </span>
              <span className="mt-1 text-xs text-gray-400">
                JPG, PNG, WEBP tối đa 5MB
              </span>
              <input
                type="file"
                accept="image/*"
                onChange={handleImageChange}
                className="hidden"
              />
            </label>
            {selectedImage && (
              <button
                type="button"
                onClick={handleOcrScan}
                disabled={scanning}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-[#FF6B35] py-2 text-sm font-medium text-[#FF6B35] hover:bg-orange-50 disabled:opacity-60 transition-colors"
              >
                {scanning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ScanText className="h-4 w-4" />
                )}
                {scanning ? 'Đang quét ảnh...' : 'Quét tên + giá từ ảnh (OCR)'}
              </button>
            )}
          </div>

          {/* Status */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Trạng thái</label>
            <select
              value={form.status}
              onChange={(e) => set('status', e.target.value as 'active' | 'inactive')}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
            >
              <option value="active">Đang bán</option>
              <option value="inactive">Ngừng bán</option>
            </select>
          </div>

          {/* Footer buttons */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 py-2.5 border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-xl font-medium hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting ? 'Đang lưu...' : 'Thêm sản phẩm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- OCR Bulk Import Modal ---------- */
interface OcrImportRow {
  selected: boolean;
  name: string;
  price: string;
  initialQuantity: string;
  error?: string;
}

function checkImportRow(row: OcrImportRow): string | undefined {
  if (!row.name.trim()) return 'Chưa có tên sản phẩm';
  if (!parseWholeNumber(row.price)) return PRICE_ERROR;
  if (row.initialQuantity.trim() && parseWholeNumber(row.initialQuantity) === null) {
    return QUANTITY_ERROR;
  }
  return undefined;
}

interface OcrImportModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

function OcrImportModal({ onClose, onSuccess }: OcrImportModalProps) {
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [rows, setRows] = useState<OcrImportRow[]>([]);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setSelectedImage(file);
    setScanned(false);
    setRows([]);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  };

  const handleScan = async () => {
    if (!selectedImage) return;
    setScanning(true);
    try {
      const result = await ocrScanImage(selectedImage);
      const found = result.candidates.filter((c) => c.name);
      setRows(
        found.map((c) => ({
          selected: true,
          name: c.name,
          price: c.price !== null ? String(c.price) : '',
          initialQuantity: '0',
        })),
      );
      setScanned(true);
      if (found.length === 0) {
        toast.error('Không nhận diện được sản phẩm nào. Thử chụp gần và rõ hơn.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Quét ảnh thất bại');
    } finally {
      setScanning(false);
    }
  };

  const setRow = (index: number, patch: Partial<OcrImportRow>) => {
    setRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, error: undefined, ...patch } : row)),
    );
  };

  const selectedRows = rows.filter((r) => r.selected);

  const handleImport = async () => {
    setImporting(true);
    let ok = 0;
    let failed = 0;
    const remaining: OcrImportRow[] = [];
    for (const row of rows) {
      if (!row.selected) {
        remaining.push(row);
        continue;
      }
      let error = checkImportRow(row);
      if (!error) {
        try {
          await apiFetch('/products', {
            method: 'POST',
            body: JSON.stringify({
              name: row.name.trim(),
              price: parseWholeNumber(row.price),
              unit: 'cái',
              status: 'active',
              initialQuantity: parseWholeNumber(row.initialQuantity) ?? 0,
            }),
          });
          ok++;
          continue;
        } catch (err) {
          error = errorMessage(err, 'Không thể thêm sản phẩm');
        }
      }
      failed++;
      remaining.push({ ...row, error });
    }
    setRows(remaining);
    setImporting(false);
    if (ok > 0) onSuccess();
    if (failed > 0) {
      toast.error(
        `Đã import ${ok} sản phẩm, ${failed} dòng lỗi. Sửa các dòng báo đỏ rồi bấm Import lại.`,
      );
      return;
    }
    toast.success(`Đã import ${ok} sản phẩm`);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={importing ? undefined : onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b">
          <h2 className="text-lg font-bold">Import sản phẩm từ ảnh (OCR)</h2>
          <button
            onClick={onClose}
            disabled={importing}
            className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        <fieldset disabled={importing} className="min-w-0 p-5 space-y-4">
          {/* Image picker + scan */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <label className="flex flex-1 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center hover:border-[#FF6B35] hover:bg-orange-50 transition-colors">
              {previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt="Ảnh cần quét" className="mb-2 max-h-40 rounded-xl object-contain" />
              ) : (
                <Camera className="mb-2 h-10 w-10 text-gray-300" />
              )}
              <span className="text-sm font-medium text-gray-700">
                {selectedImage ? 'Chọn ảnh khác' : 'Chụp / chọn ảnh hóa đơn, danh sách sản phẩm'}
              </span>
              <input type="file" accept="image/*" onChange={handleImageChange} className="hidden" />
            </label>
            {selectedImage && (
              <button
                type="button"
                onClick={handleScan}
                disabled={scanning}
                className="flex items-center justify-center gap-2 rounded-xl bg-[#FF6B35] px-5 py-3 text-sm font-medium text-white hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-60 transition-colors"
              >
                {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanText className="h-4 w-4" />}
                {scanning ? 'Đang quét...' : 'Quét ảnh'}
              </button>
            )}
          </div>

          {/* Result rows */}
          {scanned && rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-gray-500">
                    <th className="py-2 pr-2">
                      <input
                        type="checkbox"
                        checked={rows.every((r) => r.selected)}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r) => ({ ...r, selected: e.target.checked })))
                        }
                        className="accent-[#FF6B35]"
                      />
                    </th>
                    <th className="py-2 pr-2">Tên sản phẩm</th>
                    <th className="py-2 pr-2 w-32">Giá bán (đ)</th>
                    <th className="py-2 w-24">SL nhập kho</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-2 pr-2">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => setRow(i, { selected: e.target.checked })}
                          className="accent-[#FF6B35]"
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) => setRow(i, { name: e.target.value })}
                          className="w-full rounded-lg border px-2 py-1.5"
                        />
                        {row.error && <p className="mt-1 text-xs text-red-500">{row.error}</p>}
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={row.price}
                          onChange={(e) => setRow(i, { price: e.target.value })}
                          className="w-full rounded-lg border px-2 py-1.5"
                        />
                      </td>
                      <td className="py-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={row.initialQuantity}
                          onChange={(e) => setRow(i, { initialQuantity: e.target.value })}
                          className="w-full rounded-lg border px-2 py-1.5"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </fieldset>

        <div className="p-4 border-t flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="flex-1 py-2.5 border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors text-sm"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={importing || selectedRows.length === 0}
            className="flex-1 py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-xl font-medium hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm flex items-center justify-center gap-2"
          >
            {importing && <Loader2 className="h-4 w-4 animate-spin" />}
            {importing ? 'Đang import...' : `Import ${selectedRows.length} sản phẩm`}
          </button>
        </div>
      </div>
    </div>
  );
}

interface EditProductModalProps {
  productId: string;
  categories: Category[];
  canDelete: boolean;
  canAdjustStock: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

function EditProductModal({
  productId,
  categories,
  canDelete,
  canAdjustStock,
  onClose,
  onSuccess,
}: EditProductModalProps) {
  const [product, setProduct] = useState<Product | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<ProductFormData>(defaultForm);
  const [variantRows, setVariantRows] = useState<VariantFormRow[]>([]);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ title: string; details: string[] } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof ProductFormData, string>>>({});
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const hasVariants = variantRows.length > 0;
  const imageUrl = previewUrl ?? resolveAssetUrl(product?.images?.[0]?.url);

  const showProduct = useCallback((loaded: Product) => {
    const stockText = (variantId: string | null) =>
      String(
        loaded.inventory?.find((inv) => (inv.variantId ?? null) === variantId)?.quantity ?? '',
      );
    setForm({
      name: loaded.name,
      sku: loaded.sku ?? '',
      barcode: loaded.barcode ?? '',
      categoryId: loaded.categoryId ?? '',
      price: String(loaded.price ?? ''),
      costPrice: String(loaded.costPrice ?? ''),
      unit: loaded.unit ?? 'cái',
      initialQuantity: stockText(null),
      status: loaded.status === 'inactive' ? 'inactive' : 'active',
    });
    setVariantRows(
      (loaded.variants ?? []).map((variant) => ({
        id: variant.id,
        name: variant.name,
        sku: variant.sku ?? '',
        barcode: variant.barcode ?? '',
        price: String(variant.price),
        costPrice: String(variant.costPrice ?? ''),
        initialQuantity: stockText(variant.id),
      })),
    );
    setProduct(loaded);
    setLoadError(null);
  }, []);

  const loadProduct = useCallback(
    () =>
      apiFetch<Product>(`/products/${productId}`)
        .then(showProduct)
        .catch((err) => {
          setProduct(null);
          setLoadError(err instanceof Error ? err.message : 'Không thể tải sản phẩm');
        }),
    [productId, showProduct],
  );

  useEffect(() => {
    void loadProduct();
  }, [loadProduct]);

  // Chỉ những dòng tồn kho mà người dùng thật sự sửa so với số đã tải
  const getStockChanges = () =>
    (product?.inventory ?? []).flatMap((inv) => {
      const row = inv.variantId
        ? variantRows.find((r) => r.id === inv.variantId)
        : hasVariants
          ? undefined
          : form;
      const newQuantity = row && parseWholeNumber(row.initialQuantity);
      if (
        !row ||
        row.initialQuantity.trim() === String(inv.quantity) ||
        newQuantity === inv.quantity
      ) {
        return [];
      }
      return [{ inv, newQuantity, label: hasVariants ? `Tồn kho ${row.name.trim()}` : 'Tồn kho' }];
    });

  const handleDelete = async () => {
    if (!window.confirm(`Xóa sản phẩm "${product?.name}"? Sản phẩm sẽ không còn hiển thị trong danh sách và POS.`)) {
      return;
    }
    setDeleting(true);
    try {
      await apiFetch(`/products/${productId}`, { method: 'DELETE' });
      toast.success('Đã xóa sản phẩm');
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xóa sản phẩm');
      setDeleting(false);
    }
  };

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const set = (field: keyof ProductFormData, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const validate = () => {
    const nextErrors: Partial<Record<keyof ProductFormData, string>> = {};

    if (!form.name.trim()) nextErrors.name = 'Tên sản phẩm không được để trống';
    const badStock = getStockChanges().find((change) => change.newQuantity === null);
    let rowError: string | null = null;
    if (hasVariants) {
      rowError =
        validateVariantRows(variantRows.filter((r) => !isBlankVariantRow(r))) ??
        (badStock ? `${badStock.label}: ${QUANTITY_ERROR}` : null);
    } else {
      Object.assign(nextErrors, validatePrices(form));
      if (badStock) nextErrors.initialQuantity = QUANTITY_ERROR;
    }

    setVariantError(rowError);
    setErrors(nextErrors);
    return !rowError && Object.keys(nextErrors).length === 0;
  };

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setSelectedImage(file);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validate()) return;

    const stockChanges = getStockChanges();
    const variants = variantRows.filter((r) => !isBlankVariantRow(r)).map(toVariantPayload);

    setSubmitting(true);
    setSaveError(null);
    try {
      await apiFetch(`/products/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name.trim(),
          sku: form.sku.trim() || null,
          barcode: form.barcode.trim() || null,
          categoryId: form.categoryId || null,
          unit: form.unit.trim() || 'cái',
          status: form.status,
          ...(hasVariants
            ? { price: Math.min(...variants.map((v) => Number(v.price))), variants }
            : {
                price: parseWholeNumber(form.price),
                costPrice: parseWholeNumber(form.costPrice),
              }),
        }),
      });
    } catch (err) {
      const message = errorMessage(err, 'Không thể cập nhật sản phẩm');
      setSaveError({ title: 'Chưa lưu được sản phẩm:', details: [message] });
      toast.error(message);
      setSubmitting(false);
      return;
    }

    const failed: string[] = [];
    for (const { inv, newQuantity, label } of stockChanges) {
      try {
        await apiFetch('/inventory/adjustment', {
          method: 'POST',
          body: JSON.stringify({
            productId,
            variantId: inv.variantId ?? undefined,
            newQuantity,
            expectedQuantity: inv.quantity,
            notes: 'Cập nhật tồn kho từ màn hình sản phẩm',
          }),
        });
      } catch (err) {
        failed.push(
          `${label} (bạn nhập ${newQuantity}): ${errorMessage(err, 'Không thể cập nhật tồn kho')}`,
        );
      }
    }

    if (selectedImage) {
      const formData = new FormData();
      formData.append('image', selectedImage);
      try {
        await apiFetch(`/products/${productId}/images`, { method: 'POST', body: formData });
        setSelectedImage(null);
        setPreviewUrl(null);
      } catch (err) {
        failed.push(`Hình ảnh: ${errorMessage(err, 'Không thể tải ảnh lên')}`);
      }
    }

    onSuccess();
    if (failed.length === 0) {
      toast.success('Cập nhật sản phẩm thành công');
      onClose();
      return;
    }

    // Tải lại để lần lưu sau dùng tồn kho mới nhất và không tạo trùng phân loại vừa thêm
    await loadProduct();
    setSaveError({
      title: 'Thông tin sản phẩm đã lưu, nhưng các phần sau chưa lưu được. Form đã tải lại số mới nhất:',
      details: failed,
    });
    toast.error(`Chưa lưu được: ${failed.join('; ')}`);
    setSubmitting(false);
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={submitting ? undefined : onClose}
    >
      <div
        className="bg-white rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b">
          <h2 className="text-lg font-bold">Chỉnh sửa sản phẩm</h2>
          <button
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        {!product && (
          <div className="flex flex-col items-center gap-3 p-10 text-center text-sm text-gray-500">
            {loadError ? (
              <>
                <p className="text-red-600">{loadError}</p>
                <button
                  type="button"
                  onClick={() => void loadProduct()}
                  className="font-medium text-[#FF6B35] hover:underline"
                >
                  Tải lại
                </button>
              </>
            ) : (
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            )}
          </div>
        )}

        {product && (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Tên sản phẩm</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                  errors.name ? 'border-red-400' : 'border-gray-300'
                }`}
              />
              {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">SKU</label>
                <input
                  type="text"
                  value={form.sku}
                  onChange={(e) => set('sku', e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Barcode</label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => set('barcode', e.target.value)}
                  onKeyDown={ignoreScannerEnter}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
                />
              </div>
            </div>

            {hasVariants ? (
              <VariantRowsEditor
                rows={variantRows}
                onChange={(rows) => {
                  setVariantRows(rows);
                  setVariantError(null);
                }}
                error={variantError}
                isStockLocked={(row) =>
                  !!row.id &&
                  (!canAdjustStock || !product.inventory?.some((inv) => inv.variantId === row.id))
                }
              />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Giá bán</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.price}
                    onChange={(e) => set('price', e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                      errors.price ? 'border-red-400' : 'border-gray-300'
                    }`}
                  />
                  {errors.price && <p className="text-red-500 text-xs mt-1">{errors.price}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Giá vốn</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.costPrice}
                    onChange={(e) => set('costPrice', e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none ${
                      errors.costPrice ? 'border-red-400' : 'border-gray-300'
                    }`}
                  />
                  {errors.costPrice && <p className="text-red-500 text-xs mt-1">{errors.costPrice}</p>}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setVariantRows([
                      {
                        ...emptyVariantRow,
                        price: form.price,
                        costPrice: form.costPrice,
                        initialQuantity: form.initialQuantity,
                      },
                    ])
                  }
                  className="col-span-2 flex items-center gap-1 text-sm font-medium text-[#FF6B35] hover:underline"
                >
                  <Plus className="h-4 w-4" /> Chia thành nhiều phân loại (size, màu sắc...)
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Đơn vị tính</label>
                <input
                  type="text"
                  value={form.unit}
                  onChange={(e) => set('unit', e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
                />
              </div>
              {!hasVariants && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Tồn kho</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={form.initialQuantity}
                    onChange={(e) => set('initialQuantity', e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none disabled:bg-gray-100 disabled:text-gray-500 ${
                      errors.initialQuantity ? 'border-red-400' : 'border-gray-300'
                    }`}
                    disabled={!canAdjustStock || !product.inventory?.some((inv) => !inv.variantId)}
                  />
                  {errors.initialQuantity && (
                    <p className="text-red-500 text-xs mt-1">{errors.initialQuantity}</p>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Danh mục</label>
              <select
                value={form.categoryId}
                onChange={(e) => set('categoryId', e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
              >
                <option value="">-- Chọn danh mục --</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Hình ảnh sản phẩm</label>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center hover:border-[#FF6B35] hover:bg-orange-50 transition-colors">
                {imageUrl ? (
                  <img src={imageUrl} alt={product.name} className="mb-3 h-28 w-28 rounded-xl object-cover shadow-sm" />
                ) : (
                  <div className="mb-3 flex h-28 w-28 items-center justify-center rounded-xl bg-white text-sm text-gray-400">
                    Chưa có ảnh
                  </div>
                )}
                <span className="text-sm font-medium text-gray-700">Chọn ảnh mới hoặc chụp từ điện thoại</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Trạng thái</label>
              <select
                value={form.status}
                onChange={(e) => set('status', e.target.value as 'active' | 'inactive')}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
              >
                <option value="active">Đang bán</option>
                <option value="inactive">Ngừng bán</option>
              </select>
            </div>

            {saveError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <p className="font-medium">{saveError.title}</p>
                <ul className="mt-1 list-disc pl-5">
                  {saveError.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              {canDelete && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting || submitting}
                  className="flex items-center justify-center gap-1.5 px-4 py-2.5 border border-red-300 text-red-600 rounded-xl font-medium hover:bg-red-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  {deleting ? 'Đang xóa...' : 'Xóa'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="flex-1 py-2.5 border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors text-sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting || deleting}
                className="flex-1 py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-xl font-medium hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitting ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}


interface CategoryManagerProps {
  categories: Category[];
  canManage: boolean;
  onChanged: () => void;
}

function CategoryManager({ categories, canManage, onChanged }: CategoryManagerProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const flatCategories = flattenCategories(categories);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      toast.error('Nhập tên danh mục');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/categories', {
        method: 'POST',
        body: JSON.stringify({
          name,
          sortOrder: flatCategories.length + 1,
        }),
      });
      setNewName('');
      toast.success('Đã thêm danh mục');
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thêm danh mục');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (category: Category) => {
    setEditingId(category.id);
    setEditingName(category.name);
  };

  const handleUpdate = async (categoryId: string) => {
    const name = editingName.trim();
    if (!name) {
      toast.error('Tên danh mục không được để trống');
      return;
    }

    setBusyId(categoryId);
    try {
      await apiFetch(`/categories/${categoryId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      setEditingId(null);
      setEditingName('');
      toast.success('Đã cập nhật danh mục');
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật danh mục');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (category: Category) => {
    const productCount = category._count?.products ?? 0;
    const message = productCount > 0
      ? `Xóa danh mục "${category.name}"? ${productCount} sản phẩm đang dùng danh mục này sẽ được bỏ danh mục.`
      : `Xóa danh mục "${category.name}"?`;

    if (!window.confirm(message)) return;

    setBusyId(category.id);
    try {
      await apiFetch(`/categories/${category.id}`, { method: 'DELETE' });
      toast.success('Đã xóa danh mục');
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xóa danh mục');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#FF6B35]">
            <Tags className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900">Danh mục sản phẩm</h2>
            <p className="mt-0.5 text-sm text-gray-500">
              Nội thất, gas, bỉm sữa, trái cây hoặc nhóm hàng riêng của cửa hàng.
            </p>
          </div>
        </div>

        {canManage && (
          <form onSubmit={handleCreate} className="flex w-full gap-2 lg:w-96">
            <input
              type="text"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Tên danh mục mới"
              className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B35]/50"
            />
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#FF6B35] px-3 py-2 text-sm font-medium text-white hover:bg-[#F0561D] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Thêm
            </button>
          </form>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {flatCategories.length === 0 ? (
          <span className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-500">
            Chưa có danh mục
          </span>
        ) : (
          flatCategories.map((category) => {
            const isEditing = editingId === category.id;
            const isBusy = busyId === category.id;

            return (
              <div
                key={category.id}
                className="flex max-w-full items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm"
              >
                {isEditing ? (
                  <input
                    type="text"
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    className="w-44 rounded-md border border-gray-300 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6B35]/50"
                    autoFocus
                  />
                ) : (
                  <span className="max-w-[13rem] truncate font-medium text-gray-700">
                    {category.name}
                  </span>
                )}

                <span className="rounded-full bg-white px-2 py-0.5 text-xs text-gray-500">
                  {category._count?.products ?? 0}
                </span>

                {canManage && (
                  <div className="flex items-center gap-1">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleUpdate(category.id)}
                          disabled={isBusy}
                          className="rounded-full p-1 text-green-600 hover:bg-green-50 disabled:opacity-50"
                          title="Lưu danh mục"
                        >
                          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditingId(null); setEditingName(''); }}
                          disabled={isBusy}
                          className="rounded-full p-1 text-gray-500 hover:bg-white disabled:opacity-50"
                          title="Hủy"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(category)}
                          disabled={isBusy}
                          className="rounded-full p-1 text-gray-500 hover:bg-white disabled:opacity-50"
                          title="Sửa danh mục"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(category)}
                          disabled={isBusy}
                          className="rounded-full p-1 text-gray-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                          title="Xóa danh mục"
                        >
                          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ---------- Main Page ---------- */
export default function ProductsPage() {
  const user = useAuthStore((state) => state.user);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);
  const latestRequest = useRef(0);
  const [products, setProducts] = useState<Product[]>([]);
  const [meta, setMeta] = useState<ProductMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showOcrModal, setShowOcrModal] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const canCreateProducts = hasPermission(user, 'products:create');
  const canUpdateProducts = hasPermission(user, 'products:update');
  const canDeleteProducts = hasPermission(user, 'products:delete');
  const canManageCategories = canCreateProducts || canUpdateProducts || canDeleteProducts;

  const categoryOptions = flattenCategories(categories);
  // Danh mục đang lọc có thể vừa bị xóa
  const categoryId = categoryOptions.some((cat) => cat.id === categoryFilter) ? categoryFilter : '';

  /* ---------- Fetch products ---------- */
  const fetchProducts = useCallback(async () => {
    // Trả lời có thể về không đúng thứ tự khi đang gõ hoặc chuyển trang, chỉ lấy lần gọi cuối
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '50' });
      if (search) params.set('search', search);
      if (categoryId) params.set('categoryId', categoryId);
      const res = await apiFetch<ProductsResponse>(`/products?${params.toString()}`);
      if (request !== latestRequest.current) return;
      setLoadError(null);
      // Xóa sản phẩm cuối cùng của trang cuối thì trang đó không còn
      const lastPage = Math.max(1, res.meta.totalPages);
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setProducts(res.data);
      setMeta(res.meta);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setLoadError(err instanceof Error ? err.message : 'Vui lòng thử lại');
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [page, search, categoryId]);

  /* ---------- Fetch categories ---------- */
  const fetchCategories = useCallback(async () => {
    try {
      const res = await apiFetch<Category[]>('/categories');
      setCategories(Array.isArray(res) ? res : []);
    } catch {
      setCategories([]);
    }
  }, []);

  useEffect(() => {
    void fetchCategories();
  }, [fetchCategories]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const handleCategoriesChanged = useCallback(() => {
    void fetchCategories();
    void fetchProducts();
  }, [fetchCategories, fetchProducts]);

  /* ---------- Debounced search ---------- */
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Sản phẩm</h1>
          <p className="text-sm text-gray-500 mt-0.5">Quản lý hàng hóa và tồn kho của cửa hàng</p>
        </div>
        {canCreateProducts ? (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowOcrModal(true)}
              className="flex items-center gap-2 border border-[#FF6B35] text-[#FF6B35] px-4 py-2 rounded-lg hover:bg-orange-50 transition-colors font-medium"
            >
              <ScanText className="h-4 w-4" />
              <span className="hidden sm:inline">Quét từ ảnh</span>
            </button>
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-2 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 px-4 py-2 rounded-lg hover:from-[#F0561D] hover:to-[#FF813A] transition-colors font-medium"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Thêm sản phẩm</span>
            </button>
          </div>
        ) : (
          <span className="rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-500">
            Bạn chỉ có quyền xem sản phẩm
          </span>
        )}
      </div>

      {/* Search & category filter */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            placeholder="Tìm sản phẩm theo tên, SKU..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 border rounded-lg bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
          />
        </div>
        <select
          aria-label="Lọc theo danh mục"
          value={categoryId}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2.5 border rounded-lg bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none sm:w-56"
        >
          <option value="">Tất cả danh mục</option>
          {categoryOptions.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>
      </div>

      <CategoryManager
        categories={categories}
        canManage={canManageCategories}
        onChanged={handleCategoriesChanged}
      />

      {/* Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {loading ? (
          <div className="flex justify-center items-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : loadError ? (
          <LoadError title="Không tải được danh sách sản phẩm" message={loadError} onRetry={fetchProducts} />
        ) : products.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            {search || categoryId ? 'Không tìm thấy sản phẩm phù hợp' : 'Chưa có sản phẩm nào'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50/80 text-left text-xs uppercase tracking-wider text-gray-400">
                  <th className="p-4 font-semibold">Sản phẩm</th>
                  <th className="p-4 font-semibold">SKU</th>
                  <th className="p-4 font-semibold hidden md:table-cell">Danh mục</th>
                  <th className="p-4 font-semibold text-right">Giá bán</th>
                  <th className="p-4 font-semibold text-right">Tồn kho</th>
                  <th className="p-4 font-semibold">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => {
                  const stock = getStock(product);
                  const isActive = product.status === 'active';
                  return (
                    <tr
                      key={product.id}
                      className={`border-t ${
                        canUpdateProducts ? 'cursor-pointer hover:bg-orange-50/50' : ''
                      }`}
                      onClick={() => {
                        if (canUpdateProducts) {
                          setSelectedProductId(product.id);
                        }
                      }}
                    >
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl bg-gray-100 text-xs text-gray-400 ring-1 ring-gray-200/60">
                            {product.images?.[0]?.url ? (
                              <img
                                src={resolveAssetUrl(product.images[0].url) ?? undefined}
                                alt={product.name}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              'No img'
                            )}
                          </div>
                          <div>
                            <span className="font-medium">{product.name}</span>
                            {(product.variants?.length ?? 0) > 0 && (
                              <span className="ml-2 inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-[#E55A2B]">
                                {product.variants!.length} phân loại
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="p-4 text-gray-500">{product.sku || '—'}</td>
                      <td className="p-4 text-gray-500 hidden md:table-cell">
                        {product.category?.name || '—'}
                      </td>
                      <td className="p-4 text-right font-medium">
                        {(() => {
                          const prices = (product.variants ?? []).map((v) => Number(v.price));
                          if (prices.length === 0) return formatCurrency(product.price);
                          const min = Math.min(...prices);
                          const max = Math.max(...prices);
                          return min === max
                            ? formatCurrency(min)
                            : `${formatCurrency(min)} – ${formatCurrency(max)}`;
                        })()}
                      </td>
                      <td className={`p-4 text-right font-medium ${stock <= 5 ? 'text-red-600' : ''}`}>
                        {stock}
                      </td>
                      <td className="p-4">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            isActive
                              ? 'bg-green-100 text-green-700'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {isActive ? 'Đang bán' : 'Ngừng bán'}
                        </span>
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

      {/* Add Product Modal */}
      {showAddModal && (
        <AddProductModal
          categories={categoryOptions}
          onClose={() => setShowAddModal(false)}
          onSuccess={fetchProducts}
        />
      )}

      {showOcrModal && (
        <OcrImportModal
          onClose={() => setShowOcrModal(false)}
          onSuccess={fetchProducts}
        />
      )}

      {selectedProductId && canUpdateProducts && (
        <EditProductModal
          productId={selectedProductId}
          categories={categoryOptions}
          canDelete={canDeleteProducts}
          canAdjustStock={isOwner(user)}
          onClose={() => setSelectedProductId(null)}
          onSuccess={fetchProducts}
        />
      )}
    </div>
  );
}
