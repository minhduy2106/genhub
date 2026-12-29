'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, Plus, Minus, Trash2, ShoppingCart, X, User, Loader2, UserPlus, Phone } from 'lucide-react';
import { syncCart, useCartStore, type PaymentEntry } from '@/lib/stores/cart.store';
import { useAuthStore } from '@/lib/stores/auth.store';
import { formatCurrency } from '@/lib/utils/format';
import { ApiError, apiFetch } from '@/lib/api';
import { useOnline } from '@/lib/use-online';
import { toast } from 'sonner';
import PaymentModal from '@/components/pos/PaymentModal';
import Receipt, { type ReceiptData } from '@/components/pos/Receipt';
import type { BankSettings } from '@/lib/utils/vietqr';

/* ---------- Types ---------- */
interface ProductVariant {
  id: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  price: number | string;
  isActive?: boolean;
}

interface Product {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  price: number;
  costPrice: number;
  categoryId: string | null;
  status: string;
  hasVariants?: boolean;
  variants?: ProductVariant[];
  images?: { url: string }[];
  inventory?: { quantity: number; variantId?: string | null }[];
}

interface ProductPage {
  data: Product[];
  meta: { totalPages: number };
}

interface Category {
  id: string;
  name: string;
  slug: string;
}

interface Customer {
  id: string;
  fullName: string;
  phone?: string | null;
}

interface StoreInfo {
  phone?: string | null;
  address?: string | null;
  settings?: { bank?: BankSettings; invoiceFooter?: string };
}

interface PosOrderResponse {
  order: { id: string; code: string; totalAmount: number; status: string };
  changeAmount: number;
}

/* ---------- Helpers ---------- */
function getActiveVariants(product: Product): ProductVariant[] {
  return (product.variants ?? []).filter((v) => v.isActive !== false);
}

function getVariantStock(product: Product, variantId: string | null): number {
  return (product.inventory ?? [])
    .filter((inv) => (inv.variantId ?? null) === variantId)
    .reduce((sum, inv) => sum + inv.quantity, 0);
}

function getStock(product: Product): number {
  const variants = getActiveVariants(product);
  if (variants.length === 0) return getVariantStock(product, null);
  return variants.reduce((sum, v) => sum + getVariantStock(product, v.id), 0);
}

function getImage(product: Product): string | null {
  return product.images?.[0]?.url ?? null;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function fetchProducts(search: string, categoryId: string | null = null, page = 1) {
  const params = new URLSearchParams({ status: 'active', limit: '50', page: String(page) });
  if (search) params.set('search', search);
  if (categoryId) params.set('categoryId', categoryId);
  return apiFetch<ProductPage>(`/products?${params}`);
}

function findByCode(products: Product[], code: string) {
  const wanted = code.toLowerCase();
  for (const field of ['barcode', 'sku'] as const) {
    for (const product of products) {
      const variant = getActiveVariants(product).find((v) => v[field]?.toLowerCase() === wanted);
      if (variant || product[field]?.toLowerCase() === wanted) return { product, variant };
    }
  }
  return null;
}

/* ---------- Quick Create Customer Inline Form ---------- */
interface QuickCreateCustomerProps {
  initialName?: string;
  onClose: () => void;
  onCreated: (customer: Customer) => void;
}

function QuickCreateCustomer({ initialName = '', onClose, onCreated }: QuickCreateCustomerProps) {
  const [fullName, setFullName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      toast.error('Vui lòng nhập họ tên');
      return;
    }
    if (!phone.trim()) {
      toast.error('Vui lòng nhập số điện thoại');
      return;
    }
    setLoading(true);
    try {
      const customer = await apiFetch<Customer>('/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
        }),
      });
      toast.success(`Đã thêm khách hàng: ${customer.fullName}`);
      onCreated(customer);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo khách hàng');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border-t border-orange-100 bg-orange-50 p-3 space-y-2">
      <div className="flex items-center justify-between mb-1">
        <p className="text-xs font-semibold text-orange-700 uppercase tracking-wide">
          Thêm khách hàng mới
        </p>
        <button
          type="button"
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600"
          aria-label="Đóng"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <form onSubmit={handleSubmit} className="space-y-2">
        <input
          ref={nameRef}
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Họ tên khách hàng *"
          className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
        />
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="Số điện thoại *"
          className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none bg-white"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-1.5 border rounded-lg text-xs text-gray-600 hover:bg-white"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex-1 py-1.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-lg text-xs font-medium hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-50 flex items-center justify-center gap-1"
          >
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <UserPlus className="h-3 w-3" />
            )}
            {loading ? 'Đang thêm...' : 'Tạo & chọn'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- Component ---------- */
export default function PosPage() {
  const authUser = useAuthStore((s) => s.user);
  const storeName = authUser?.store?.name ?? 'TINHUB POS';

  const online = useOnline();

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [showCart, setShowCart] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchEdits = useRef(0);

  // Data state. listKey cho biết danh sách đang giữ thuộc về lần tìm nào.
  const listKey = `${activeCategory ?? ''}|${query}`;
  const [list, setList] = useState<{
    key: string;
    products: Product[];
    pages: number;
    totalPages: number;
  } | null>(null);
  const [listError, setListError] = useState<{ key: string; message: string } | null>(null);
  const [paging, setPaging] = useState({ key: listKey, pages: 1 });
  const [reload, setReload] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesFailed, setCategoriesFailed] = useState(false);

  const pages = paging.key === listKey ? paging.pages : 1;
  const currentList = list?.key === listKey ? list : null;
  const currentError = listError?.key === listKey ? listError.message : null;

  // Customer search
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResult, setCustomerResult] = useState<{
    query: string;
    customers: Customer[];
    error?: string;
  } | null>(null);
  const [customerRetry, setCustomerRetry] = useState(0);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const customerRef = useRef<HTMLDivElement>(null);
  const customerInputRef = useRef<HTMLInputElement>(null);

  const customerQuery = customerSearch.trim();
  const customerFound = customerResult?.query === customerQuery ? customerResult : null;
  const customerSearching = customerQuery !== '' && !customerFound;
  const customerResults = (customerQuery && customerFound?.customers) || [];

  // Payment & Receipt
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [receiptData, setReceiptData] = useState<ReceiptData | null>(null);

  // Chọn phân loại (màu/size/kích cỡ) trước khi thêm vào giỏ
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null);

  // Thông tin in hóa đơn và tài khoản VietQR; undefined: chưa tải được
  const [storeInfo, setStoreInfo] = useState<StoreInfo>();
  const bankSettings = storeInfo?.settings?.bank;
  const bank =
    storeInfo && (bankSettings?.bin && bankSettings.accountNumber ? bankSettings : null);

  const cart = useCartStore();
  // Đã gửi đơn nhưng chưa rõ kết quả: chỉ được gửi lại đúng đơn đó
  const locked = cart.unconfirmed !== null;
  const cartVisible = showCart || locked;
  const overstocked = cart.items.some((item) => item.quantity > item.stock);

  const loadStoreInfo = useCallback(() => {
    apiFetch<StoreInfo>('/auth/store')
      .then(setStoreInfo)
      .catch(() => {
        // Không chặn bán hàng: ô chuyển khoản tự báo lỗi và có nút thử lại
      });
  }, []);

  const loadCategories = useCallback(() => {
    apiFetch<Category[]>('/categories')
      .then((result) => {
        setCategories(result);
        setCategoriesFailed(false);
      })
      .catch(() => setCategoriesFailed(true));
  }, []);

  useEffect(() => {
    loadStoreInfo();
    loadCategories();
  }, [loadStoreInfo, loadCategories]);

  /* ---------- Products: category, search and paging are done by the server ---------- */
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 400);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let stale = false;
    Promise.all(
      Array.from({ length: pages }, (_, i) => fetchProducts(query, activeCategory, i + 1)),
    )
      .then((results) => {
        if (stale) return;
        setList({
          key: listKey,
          products: results.flatMap((result) => result.data),
          pages,
          totalPages: results[0].meta.totalPages,
        });
        setListError(null);
      })
      .catch((err) => {
        if (!stale) {
          setListError({ key: listKey, message: errorMessage(err, 'Không thể tải sản phẩm') });
        }
      });
    return () => {
      stale = true;
    };
  }, [query, activeCategory, listKey, pages, reload]);

  const retryProducts = () => {
    setListError(null);
    setReload((n) => n + 1);
  };

  /* ---------- Debounced customer search ---------- */
  useEffect(() => {
    if (!customerQuery) return;
    let stale = false;
    const timer = setTimeout(() => {
      apiFetch<Customer[]>(`/customers/search?q=${encodeURIComponent(customerQuery)}`)
        .then((customers) => {
          if (!stale) setCustomerResult({ query: customerQuery, customers });
        })
        .catch((err) => {
          if (!stale) {
            setCustomerResult({
              query: customerQuery,
              customers: [],
              error: errorMessage(err, 'Không tìm được khách hàng'),
            });
          }
        });
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [customerQuery, customerRetry]);

  /* ---------- Close customer dropdown on outside press ---------- */
  const { customerId, setCustomer } = cart;
  const closeCustomerDropdown = useCallback(() => {
    setShowCustomerDropdown(false);
    // If user typed something but didn't select, store it as customerName
    if (customerQuery && !customerId) {
      setCustomer(null, customerQuery, null);
      setCustomerSearch('');
    }
  }, [customerQuery, customerId, setCustomer]);

  useEffect(() => {
    // Đang nhập khách mới thì chỉ đóng bằng nút của khung đó, để không mất chữ đã gõ
    if (!showCustomerDropdown || showQuickCreate) return;
    function handlePress(e: PointerEvent) {
      if (!customerRef.current?.contains(e.target as Node)) closeCustomerDropdown();
    }
    document.addEventListener('pointerdown', handlePress);
    return () => document.removeEventListener('pointerdown', handlePress);
  }, [showCustomerDropdown, showQuickCreate, closeCustomerDropdown]);

  /* ---------- Update cart lines to the current price and stock ---------- */
  const refreshCart = useCallback(async () => {
    const ids = [...new Set(useCartStore.getState().items.map((item) => item.productId))];
    const changes: string[] = [];
    // null: sản phẩm đã bị xóa
    const fresh = new Map<string, Product | null>();
    await Promise.all(
      ids.map(async (id) => {
        try {
          fresh.set(id, await apiFetch<Product>(`/products/${id}`));
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) fresh.set(id, null);
        }
      }),
    );

    const { items, setItems } = useCartStore.getState();
    setItems(
      items.map((item) => {
        const product = fresh.get(item.productId);
        if (product === undefined) {
          changes.push(`${item.name}: chưa tải lại được giá và tồn kho`);
          return item;
        }
        const variant =
          product && getActiveVariants(product).find((v) => v.id === item.variantId);
        if (product?.status !== 'active' || (item.variantId && !variant)) {
          changes.push(`${item.name}: không còn bán`);
          return { ...item, stock: 0 };
        }

        const price = Number((variant ?? product).price);
        const stock = getVariantStock(product, item.variantId ?? null);
        if (price !== item.price) {
          changes.push(
            `${item.name}: giá đổi từ ${formatCurrency(item.price)} thành ${formatCurrency(price)}`,
          );
        }
        if (stock < item.quantity) changes.push(`${item.name}: kho chỉ còn ${stock}`);
        return { ...item, price, stock };
      }),
    );

    if (changes.length > 0) {
      toast.warning('Giỏ hàng có thay đổi', {
        description: changes.map((change) => <p key={change}>{change}</p>),
        duration: 15_000,
      });
    }
  }, []);

  // Giỏ được giữ lại từ lần mở trước có thể mang giá và tồn kho cũ
  useEffect(() => {
    const { items, unconfirmed } = useCartStore.getState();
    if (items.length > 0 && !unconfirmed) void refreshCart();
  }, [refreshCart]);

  /* ---------- Add to cart ---------- */
  const addToCart = (product: Product, variant?: ProductVariant) => {
    const state = useCartStore.getState();
    if (state.unconfirmed) {
      toast.error('Đơn trước chưa rõ kết quả. Vui lòng gửi lại đơn đó trước khi bán tiếp.');
      return;
    }

    const name = variant ? `${product.name} (${variant.name})` : product.name;
    const stock = getVariantStock(product, variant?.id ?? null);
    if (stock <= 0) {
      toast.error(`"${name}" đã hết hàng`);
      return;
    }

    const cartItem = state.items.find(
      (item) => item.productId === product.id && item.variantId === variant?.id,
    );
    if (cartItem && cartItem.quantity >= stock) {
      toast.error(`"${name}" chỉ còn ${stock} sản phẩm`);
      return;
    }

    state.addItem({
      productId: product.id,
      variantId: variant?.id,
      name,
      price: Number((variant ?? product).price),
      image: getImage(product),
      stock,
    });
  };

  const handleSelectProduct = (product: Product) => {
    if (getActiveVariants(product).length > 0) {
      setVariantPickerProduct(product);
    } else {
      addToCart(product);
    }
  };

  /* ---------- Scan: Enter adds the exact barcode / SKU ---------- */
  const submitCode = async (code: string) => {
    const edits = searchEdits.current;
    try {
      const { data } = await fetchProducts(code);
      const untouched = searchEdits.current === edits;
      const match = findByCode(data, code);
      if (!match) {
        if (untouched) setQuery(code);
        if (data.length === 0 || !untouched || !searchRef.current?.offsetParent) {
          toast.error(`Không có sản phẩm nào mang mã "${code}"`);
        }
        return;
      }

      if (match.variant) {
        addToCart(match.product, match.variant);
      } else if (variantPickerProduct && getActiveVariants(match.product).length > 0) {
        // Mở cửa sổ mới sẽ làm mất món đang chờ chọn phân loại
        toast.error(`Chưa thêm "${match.product.name}"`, {
          description: `Chọn phân loại cho "${variantPickerProduct.name}" trước rồi quét lại.`,
        });
      } else {
        handleSelectProduct(match.product);
      }
      if (untouched) {
        setSearch('');
        // Đang nhập khách hàng dở thì để nguyên con trỏ ở đó
        if (document.activeElement !== customerInputRef.current) searchRef.current?.focus();
      }
    } catch (err) {
      toast.error(`Chưa thêm được mã "${code}", vui lòng quét lại`, {
        description: errorMessage(err, ''),
      });
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const code = e.currentTarget.value.trim();
    if (e.key !== 'Enter' || !code) return;

    // Bôi đen để lần quét kế tiếp ghi đè, không phải chờ máy chủ trả lời lần này
    e.currentTarget.select();
    void submitCode(code);
  };

  /* ---------- Scanner types like a keyboard, whatever is on screen ---------- */
  const scanned = useRef({ text: '', at: 0 });
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      const inCustomerBox = target === customerInputRef.current;
      if (!inCustomerBox && target.closest('input, textarea, select')) return;

      const isCharacter = e.key.length === 1 && e.key !== ' ';
      const dialogOpen = showPaymentModal || !!receiptData || !!variantPickerProduct;
      if (!inCustomerBox && !dialogOpen && searchRef.current?.offsetParent) {
        if (isCharacter) {
          searchRef.current.focus();
          searchRef.current.select();
        }
        return;
      }

      // Ô tìm kiếm đang bị che hoặc con trỏ nằm ở ô khách hàng: tự gom mã. Mã phải liền một mạch,
      // nên chữ gõ tay trước đó nửa giây không bị tính vào.
      const scan = scanned.current;
      if (e.timeStamp - scan.at > 500) scan.text = '';
      if (isCharacter) {
        scan.text += e.key;
        scan.at = e.timeStamp;
        return;
      }
      if (e.key !== 'Enter' || !scan.text) return;

      const code = scan.text;
      if (inCustomerBox) {
        // Số điện thoại (10 số, đầu 0 hoặc 84) là đang tìm khách, không phải mã vạch
        if (!/^\d{8,}$/.test(code) || /^(0|84)\d{9}$/.test(code)) return;
        setCustomerSearch((text) => text.replace(code, ''));
      }
      scan.text = '';
      // Không cho phím Enter của máy quét bấm vào nút đang được chọn
      e.preventDefault();

      if (showPaymentModal) {
        toast.error(`Chưa thêm mã "${code}": đang thanh toán`, {
          description: 'Đóng cửa sổ thanh toán rồi quét lại.',
        });
        return;
      }
      setReceiptData(null);
      searchEdits.current++;
      setSearch(code);
      void submitCode(code);
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  });

  const handleCartQuantityChange = (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => {
    const cartItem = cart.items.find(
      (item) => item.productId === productId && item.variantId === variantId,
    );

    if (!cartItem) return;

    if (quantity > cartItem.stock) {
      toast.error(`Món "${cartItem.name}" chỉ còn ${cartItem.stock} sản phẩm`);
      cart.updateQuantity(productId, cartItem.stock, variantId);
      return;
    }

    cart.updateQuantity(productId, quantity, variantId);
  };

  /* ---------- Select customer ---------- */
  const selectCustomer = (customer: Customer) => {
    cart.setCustomer(customer.id, customer.fullName, customer.phone ?? null);
    setCustomerSearch('');
    setShowCustomerDropdown(false);
    setShowQuickCreate(false);
  };

  const clearCustomer = () => {
    cart.setCustomer(null, null, null);
    setCustomerSearch('');
    // Refocus input for convenience
    setTimeout(() => customerInputRef.current?.focus(), 50);
  };

  /* ---------- Payment flow ---------- */
  const handleOpenPayment = () => {
    // Lấy lại để QR không trỏ vào tài khoản cũ khi chủ cửa hàng vừa đổi
    loadStoreInfo();
    setShowPaymentModal(true);
  };

  const handleConfirmPayment = async (payments: PaymentEntry[]) => {
    syncCart();
    if (useCartStore.getState().requestId !== cart.requestId) {
      setShowPaymentModal(false);
      toast.error('Giỏ hàng vừa đổi ở tab khác. Vui lòng kiểm tra lại rồi thanh toán.');
      return;
    }

    const isRetry = locked;
    const subtotal = cart.subtotal();
    const total = cart.total();
    cart.startPayment(payments);
    setPaymentLoading(true);

    let result: PosOrderResponse;
    try {
      result = await apiFetch<PosOrderResponse>('/orders/pos', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          clientRequestId: cart.requestId,
          items: cart.items.map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? null,
            unitPrice: item.price,
            quantity: item.quantity,
          })),
          payments,
          customerId: cart.customerId ?? undefined,
          customerName: !cart.customerId && cart.customerName ? cart.customerName : undefined,
          customerPhone: !cart.customerId && cart.customerPhone ? cart.customerPhone : undefined,
          discountAmount: cart.discount || 0,
          discountType: 'fixed' as const,
        }),
      });
      if (!result?.order) throw new ApiError('Máy chủ trả lời không đúng định dạng.', 0);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      // 4xx là máy chủ từ chối nên đơn chắc chắn chưa lưu. Riêng khi gửi lại, 401/403/429 bị chặn
      // trước khi máy chủ kịp tra mã, nên lần gửi đầu vẫn có thể đã lưu.
      const rejected =
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        !(isRetry && [401, 403, 429].includes(status));

      setShowPaymentModal(false);
      setPaymentLoading(false);
      toast.error(errorMessage(err, 'Thanh toán thất bại'));
      if (rejected) {
        cart.rejectPayment();
        setReload((n) => n + 1);
        void refreshCart();
      }
      return;
    }

    // Tab khác có thể đã gửi lại xong đơn này và đang bán cho khách kế tiếp
    syncCart();
    if (useCartStore.getState().requestId === cart.requestId) cart.clear();
    setPaymentLoading(false);
    setShowPaymentModal(false);
    setShowCart(false);
    setReload((n) => n + 1);
    setReceiptData({
      orderCode: result.order.code,
      createdAt: new Date().toISOString(),
      items: cart.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.price,
        lineTotal: item.price * item.quantity,
      })),
      subtotal,
      discountAmount: cart.discount,
      totalAmount: result.order.totalAmount,
      payments,
      changeAmount: result.changeAmount,
      customerName: cart.customerName,
      customerPhone: cart.customerPhone,
      storeName,
      storeAddress: storeInfo?.address,
      storePhone: storeInfo?.phone,
      invoiceFooter: storeInfo?.settings?.invoiceFooter,
    });
    toast.success('Tạo đơn hàng thành công', {
      description: `Mã đơn ${result.order.code} • ${formatCurrency(result.order.totalAmount)}`,
    });
    if (result.order.totalAmount !== total) {
      toast.warning('Giá vừa thay đổi trên máy chủ', {
        description: `Tổng đơn đã lưu là ${formatCurrency(result.order.totalAmount)}, không phải ${formatCurrency(total)}. Vui lòng báo lại cho khách.`,
        duration: 15_000,
      });
    }
  };

  const handleDiscardUnconfirmed = () => {
    if (
      window.confirm(
        'Đơn này có thể đã được lưu. Hãy xem trang Đơn hàng trước khi bỏ. Vẫn bỏ giỏ hàng này?',
      )
    ) {
      cart.clear();
    }
  };

  /* ---------- Render ---------- */
  return (
    <>
      <div className="flex flex-col lg:flex-row gap-4 h-[calc(100dvh-9.5rem)] lg:h-[calc(100dvh-6.5rem)]">
        {/* Product Grid */}
        <div className={`min-w-0 flex-1 flex flex-col ${cartVisible ? 'hidden lg:flex' : ''}`}>
          {/* Search */}
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              ref={searchRef}
              type="text"
              placeholder="Tìm sản phẩm, mã SKU, barcode..."
              value={search}
              onChange={(e) => {
                searchEdits.current++;
                setSearch(e.target.value);
              }}
              onKeyDown={handleSearchKeyDown}
              className="w-full pl-10 pr-4 py-3 border rounded-xl bg-white focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
            />
          </div>

          {/* Category tabs */}
          <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
            <button
              onClick={() => setActiveCategory(null)}
              className={`px-4 py-1.5 rounded-full text-sm whitespace-nowrap ${
                !activeCategory ? 'bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25' : 'bg-white text-gray-600 border'
              }`}
            >
              Tất cả
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-4 py-1.5 rounded-full text-sm whitespace-nowrap ${
                  activeCategory === cat.id ? 'bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25' : 'bg-white text-gray-600 border'
                }`}
              >
                {cat.name}
              </button>
            ))}
            {categoriesFailed && (
              <button onClick={loadCategories} className="px-2 text-sm whitespace-nowrap text-red-600 underline">
                Chưa tải được danh mục. Thử lại
              </button>
            )}
          </div>

          {currentError && (
            <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {currentList ? 'Giá và tồn kho bên dưới có thể đã cũ. ' : 'Chưa tải được sản phẩm. '}
              {currentError}{' '}
              <button onClick={retryProducts} className="font-semibold underline">Thử lại</button>
            </div>
          )}

          {/* Product grid */}
          <div className="flex-1 overflow-y-auto grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
            {!currentList ? (
              !currentError && (
                <div className="col-span-full flex justify-center py-12">
                  <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
                </div>
              )
            ) : currentList.products.length === 0 ? (
              <div className="col-span-full text-center py-12 text-gray-400">
                Không tìm thấy sản phẩm
              </div>
            ) : (
              currentList.products.map((product) => (
                <button
                  key={product.id}
                  onClick={() => handleSelectProduct(product)}
                  disabled={getStock(product) <= 0}
                  className="group bg-white rounded-2xl p-3 text-left border border-gray-100 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-orange-500/10 hover:ring-2 hover:ring-[#FF6B35]/70 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:shadow-sm disabled:hover:ring-0"
                >
                  <div className="aspect-square bg-gray-100 rounded-xl mb-2 flex items-center justify-center text-gray-300 overflow-hidden">
                    {getImage(product) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={getImage(product)!} alt={product.name} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
                    ) : (
                      <ShoppingCart className="h-8 w-8" />
                    )}
                  </div>
                  <p className="text-sm font-medium truncate">{product.name}</p>
                  <p className="text-xs text-gray-500">{product.sku}</p>
                  <p className="text-sm font-bold text-[#FF6B35] mt-1">
                    {getActiveVariants(product).length > 0
                      ? `Từ ${formatCurrency(Math.min(...getActiveVariants(product).map((v) => Number(v.price))))}`
                      : formatCurrency(product.price)}
                  </p>
                  <p className={`text-xs ${getStock(product) > 0 ? 'text-gray-400' : 'text-red-500 font-medium'}`}>
                    {getStock(product) > 0 ? `Kho: ${getStock(product)}` : 'Hết hàng'}
                  </p>
                </button>
              ))
            )}
            {currentList && !currentError && currentList.pages < currentList.totalPages && (
              <button
                onClick={() => setPaging({ key: listKey, pages: currentList.pages + 1 })}
                disabled={currentList.pages < pages}
                className="col-span-full rounded-xl border bg-white py-3 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                {currentList.pages < pages ? 'Đang tải...' : 'Xem thêm sản phẩm'}
              </button>
            )}
          </div>

          {/* Mobile cart toggle */}
          {cart.items.length > 0 && (
            <button
              onClick={() => setShowCart(true)}
              className="lg:hidden fixed bottom-16 right-4 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-lg shadow-orange-500/40 rounded-full p-4 z-40"
            >
              <ShoppingCart className="h-6 w-6" />
              <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full h-5 w-5 flex items-center justify-center">
                {cart.items.length}
              </span>
            </button>
          )}
        </div>

        {/* Cart Panel */}
        <div
          className={`h-full w-full lg:w-96 lg:shrink-0 bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col ${
            !cartVisible ? 'hidden lg:flex' : ''
          }`}
        >
          <div className="p-4 border-b flex items-center justify-between">
            <h2 className="font-bold">Giỏ hàng ({cart.items.length})</h2>
            {!locked && (
              <button onClick={() => setShowCart(false)} aria-label="Đóng giỏ hàng" className="lg:hidden p-1">
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          <fieldset disabled={locked} className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Customer selection */}
            <div
              className="px-4 pt-3 pb-1"
              ref={customerRef}
              onBlur={(e) => {
                // Chỉ khi rời đi bằng phím Tab. Safari không báo nút vừa được bấm (relatedTarget null).
                if (!showQuickCreate && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
                  closeCustomerDropdown();
                }
              }}
            >
              {/* Selected customer badge */}
              {cart.customerId || (cart.customerName && !showCustomerDropdown) ? (
                <div className="flex items-center justify-between p-2.5 bg-blue-50 border border-blue-200 rounded-lg">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="bg-blue-100 rounded-full p-1 shrink-0">
                      <User className="h-4 w-4 text-blue-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-blue-800 truncate">{cart.customerName}</p>
                      {cart.customerPhone && (
                        <div className="flex items-center gap-1">
                          <Phone className="h-3 w-3 text-blue-400" />
                          <p className="text-xs text-blue-500">{cart.customerPhone}</p>
                        </div>
                      )}
                      {cart.customerId && (
                        <p className="text-xs text-blue-400">Khách hàng đã lưu</p>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={clearCustomer}
                    title="Bỏ chọn khách hàng"
                    className="ml-2 shrink-0 flex items-center gap-1 text-xs text-blue-400 hover:text-red-500 border border-blue-200 hover:border-red-300 rounded px-1.5 py-0.5 transition-colors"
                  >
                    <X className="h-3 w-3" />
                    Bỏ chọn
                  </button>
                </div>
              ) : (
                /* Customer search input & dropdown */
                <div className="relative">
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
                    <input
                      ref={customerInputRef}
                      type="text"
                      placeholder="Tìm hoặc nhập tên khách hàng..."
                      value={customerSearch}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setShowQuickCreate(false);
                      }}
                      onFocus={() => setShowCustomerDropdown(true)}
                      className="w-full pl-9 pr-8 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#FF6B35]/50 focus:outline-none"
                    />
                    {customerSearch && (
                      <button
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setCustomerSearch('');
                          setShowQuickCreate(false);
                          customerInputRef.current?.focus();
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Dropdown */}
                  {showCustomerDropdown && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-white border rounded-lg shadow-lg z-20 overflow-hidden">
                      {/* Searching indicator */}
                      {customerSearching && (
                        <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-gray-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Đang tìm kiếm...
                        </div>
                      )}

                      {/* Results */}
                      {!customerSearching && customerResults.length > 0 && (
                        <div className="max-h-44 overflow-y-auto">
                          {customerResults.map((c) => (
                            <button
                              key={c.id}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => selectCustomer(c)}
                              className="w-full text-left px-3 py-2.5 text-sm hover:bg-orange-50 flex items-center gap-3 border-b last:border-b-0"
                            >
                              <div className="bg-gray-100 rounded-full p-1 shrink-0">
                                <User className="h-3.5 w-3.5 text-gray-500" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-gray-800 truncate">{c.fullName}</p>
                                {c.phone && <p className="text-xs text-gray-400">{c.phone}</p>}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}

                      {customerQuery && customerFound?.error && (
                        <div role="alert" className="p-3 text-xs text-red-600">
                          {customerFound.error}{' '}
                          <button
                            onClick={() => {
                              setCustomerResult(null);
                              setCustomerRetry((n) => n + 1);
                            }}
                            className="font-semibold underline"
                          >
                            Thử lại
                          </button>
                        </div>
                      )}

                      {/* No results — show add new option */}
                      {customerQuery && customerFound && !customerFound.error && customerResults.length === 0 && (
                        <div className="p-3">
                          <p className="text-xs text-gray-400 mb-2">
                            Không tìm thấy &ldquo;{customerSearch}&rdquo;
                          </p>
                          {!showQuickCreate ? (
                            <button
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setShowQuickCreate(true)}
                              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-lg text-sm font-medium hover:from-[#F0561D] hover:to-[#FF813A] transition-colors"
                            >
                              <UserPlus className="h-4 w-4" />
                              Thêm khách hàng mới
                            </button>
                          ) : null}
                        </div>
                      )}

                      {/* Empty state — user focused but hasn't typed */}
                      {!customerQuery && (
                        <div className="px-3 py-2.5 text-xs text-gray-400">
                          Nhập tên hoặc số điện thoại để tìm...
                        </div>
                      )}

                      {/* Quick create form embedded in dropdown */}
                      {showQuickCreate && (
                        <QuickCreateCustomer
                          initialName={customerSearch}
                          onClose={() => setShowQuickCreate(false)}
                          onCreated={selectCustomer}
                        />
                      )}

                      {/* "Thêm mới" footer — always visible when dropdown is open and results exist */}
                      {!customerSearching && !showQuickCreate && customerResults.length > 0 && (
                        <div className="border-t px-3 py-2">
                          <button
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowQuickCreate(true)}
                            className="w-full flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-gray-300 text-gray-500 rounded-lg text-xs hover:border-[#FF6B35] hover:text-[#FF6B35] transition-colors"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            Thêm khách hàng mới
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {cart.items.length === 0 ? (
                <p className="text-center text-gray-400 py-8">Giỏ hàng trống</p>
              ) : (
                cart.items.map((item) => (
                  <div
                    key={`${item.productId}-${item.variantId ?? 'default'}`}
                    className="flex items-center gap-3 p-2 bg-gray-50 rounded-lg"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{item.name}</p>
                      <p className="text-sm text-[#FF6B35]">{formatCurrency(item.price)}</p>
                      {item.quantity > item.stock && (
                        <p className="text-xs font-medium text-red-600">
                          {item.stock > 0 ? `Kho chỉ còn ${item.stock}` : 'Không còn hàng để bán'}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          handleCartQuantityChange(
                            item.productId,
                            item.quantity - 1,
                            item.variantId,
                          )
                        }
                        aria-label="Bớt một"
                        className="p-1 rounded hover:bg-gray-200"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-8 text-center text-sm font-medium">{item.quantity}</span>
                      <button
                        onClick={() =>
                          handleCartQuantityChange(
                            item.productId,
                            item.quantity + 1,
                            item.variantId,
                          )
                        }
                        aria-label="Thêm một"
                        className="p-1 rounded hover:bg-gray-200"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => cart.removeItem(item.productId, item.variantId)}
                        aria-label="Xóa khỏi giỏ"
                        className="p-1 rounded hover:bg-red-100 text-red-500 ml-1"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </fieldset>

          {/* Totals & Payment */}
          <div className="p-4 border-t space-y-3">
            {locked && !paymentLoading && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Chưa nhận được trả lời nên chưa rõ đơn này đã lưu hay chưa. Bấm &ldquo;Gửi lại đơn&rdquo;: nếu đơn
                đã lưu, máy chủ trả về đúng đơn đó, không tạo đơn thứ hai.{' '}
                <button onClick={handleDiscardUnconfirmed} className="font-semibold underline">
                  Bỏ giỏ hàng này
                </button>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">Tạm tính</span>
              <span className="font-medium">{formatCurrency(cart.subtotal())}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-gray-500">Giảm giá</span>
              <span className="font-medium">{formatCurrency(cart.discount)}</span>
            </div>
            <div className="flex justify-between text-lg font-bold border-t pt-3">
              <span>Tổng cộng</span>
              <span className="text-[#FF6B35]">{formatCurrency(cart.total())}</span>
            </div>
            <button
              onClick={() =>
                cart.unconfirmed ? void handleConfirmPayment(cart.unconfirmed) : handleOpenPayment()
              }
              disabled={
                cart.items.length === 0 || paymentLoading || !online || (!locked && overstocked)
              }
              className="w-full py-3 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-xl font-bold text-lg hover:from-[#F0561D] hover:to-[#FF813A] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {!online
                ? 'Mất kết nối mạng'
                : paymentLoading
                  ? 'Đang xử lý...'
                  : locked
                    ? 'Gửi lại đơn'
                    : 'Thanh toán'}
            </button>
          </div>
        </div>
      </div>

      {/* Payment Modal */}
      {showPaymentModal && (
        <PaymentModal
          totalAmount={cart.total()}
          onConfirm={handleConfirmPayment}
          onCancel={() => setShowPaymentModal(false)}
          isLoading={paymentLoading}
          offline={!online}
          bank={bank}
          onRetryBank={loadStoreInfo}
          qrMemo={`Thanh toan ${storeName}`}
        />
      )}

      {/* Variant picker */}
      {variantPickerProduct && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={() => setVariantPickerProduct(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-xl w-full max-w-sm max-h-[80vh] overflow-y-auto shadow-xl"
          >
            <div className="p-4 border-b flex items-center justify-between">
              <div>
                <h2 className="font-bold">{variantPickerProduct.name}</h2>
                <p className="text-xs text-gray-500">Chọn phân loại</p>
              </div>
              <button
                onClick={() => setVariantPickerProduct(null)}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-3 space-y-2">
              {getActiveVariants(variantPickerProduct).map((variant) => {
                const stock = getVariantStock(variantPickerProduct, variant.id);
                return (
                  <button
                    key={variant.id}
                    disabled={stock <= 0}
                    onClick={() => {
                      addToCart(variantPickerProduct, variant);
                      setVariantPickerProduct(null);
                    }}
                    className="w-full flex items-center justify-between rounded-xl border-2 border-gray-200 p-3 text-left hover:border-[#FF6B35] hover:bg-orange-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                  >
                    <div>
                      <p className="text-sm font-medium">{variant.name}</p>
                      <p className={`text-xs ${stock > 0 ? 'text-gray-400' : 'text-red-500'}`}>
                        {stock > 0 ? `Kho: ${stock}` : 'Hết hàng'}
                      </p>
                    </div>
                    <span className="font-bold text-[#FF6B35]">
                      {formatCurrency(Number(variant.price))}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Receipt */}
      {receiptData && (
        <Receipt
          data={receiptData}
          onClose={() => setReceiptData(null)}
        />
      )}
    </>
  );
}
