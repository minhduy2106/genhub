'use client';
import { create } from 'zustand';

export interface CartItem {
  productId: string;
  variantId?: string;
  name: string;
  price: number;
  quantity: number;
  image?: string | null;
  stock: number;
}

export interface PaymentEntry {
  method: string;
  amount: number;
}

interface CartState {
  items: CartItem[];
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  discount: number;
  /** Máy chủ dùng mã này để nhận ra cùng một lần bán khi yêu cầu được gửi lại */
  requestId: string;
  /** Khoản thanh toán đã gửi mà chưa biết kết quả. Khi còn giá trị thì giỏ bị khóa. */
  unconfirmed: PaymentEntry[] | null;
  addItem: (item: Omit<CartItem, 'quantity'>) => void;
  removeItem: (productId: string, variantId?: string) => void;
  updateQuantity: (productId: string, quantity: number, variantId?: string) => void;
  setItems: (items: CartItem[]) => void;
  setCustomer: (id: string | null, name: string | null, phone?: string | null) => void;
  setDiscount: (amount: number) => void;
  startPayment: (payments: PaymentEntry[]) => void;
  rejectPayment: () => void;
  clear: () => void;
  subtotal: () => number;
  total: () => number;
}

// UUID v4. Không dùng crypto.randomUUID vì nó không có khi mở app qua HTTP thường.
function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function emptyCart() {
  return {
    items: [],
    customerId: null,
    customerName: null,
    customerPhone: null,
    discount: 0,
    requestId: newRequestId(),
    unconfirmed: null,
  };
}

export const useCartStore = create<CartState>((set, get) => {
  // Mọi thay đổi nội dung giỏ đi qua đây. Đang chờ kết quả thì không cho đổi: gửi lại
  // cùng mã sẽ trả về đơn cũ, còn món thêm sau đó sẽ không được tính tiền.
  const edit = (change: (state: CartState) => Partial<CartState>) => {
    syncCart();
    set((state) =>
      state.unconfirmed ? state : { ...change(state), requestId: newRequestId() },
    );
  };

  return {
    ...emptyCart(),

    addItem: (item) =>
      edit((state) => {
        const existing = state.items.find(
          (i) => i.productId === item.productId && i.variantId === item.variantId,
        );
        if (existing) {
          return {
            items: state.items.map((i) =>
              i === existing
                ? { ...i, ...item, quantity: Math.min(i.quantity + 1, item.stock) }
                : i,
            ),
          };
        }
        return { items: [...state.items, { ...item, quantity: 1 }] };
      }),

    removeItem: (productId, variantId) =>
      edit((state) => ({
        items: state.items.filter(
          (i) => !(i.productId === productId && i.variantId === variantId),
        ),
      })),

    updateQuantity: (productId, quantity, variantId) =>
      edit((state) => ({
        items: quantity <= 0
          ? state.items.filter((i) => !(i.productId === productId && i.variantId === variantId))
          : state.items.map((i) =>
              i.productId === productId && i.variantId === variantId
                ? { ...i, quantity: Math.min(quantity, i.stock) }
                : i,
            ),
      })),

    setItems: (items) => edit(() => ({ items })),
    setCustomer: (id, name, phone = null) =>
      edit(() => ({ customerId: id, customerName: name, customerPhone: phone })),
    setDiscount: (amount) => edit(() => ({ discount: amount })),
    startPayment: (payments) => set({ unconfirmed: payments }),
    rejectPayment: () => set({ unconfirmed: null, requestId: newRequestId() }),
    clear: () => set(emptyCart()),
    subtotal: () => get().items.reduce((s, i) => s + i.price * i.quantity, 0),
    total: () => Math.max(0, get().subtotal() - get().discount),
  };
});

// Giỏ được lưu riêng cho từng người dùng và cửa hàng để tải lại trang hay treo máy không mất.
// Các tab dùng chung một giỏ và bản đã lưu là bản đúng. Tab nào giữ bản cũ rồi ghi đè lên sẽ làm mất
// mã của lần thanh toán đang chờ kết quả ở tab kia, và một lần bán thành hai đơn.
let storageKey: string | null = null;
let lastSaved: string | null | undefined;

useCartStore.subscribe((state) => {
  if (!storageKey) return;
  lastSaved = JSON.stringify(state);
  localStorage.setItem(storageKey, lastSaved);
});

/** Lấy giỏ mà tab khác vừa lưu */
export function syncCart() {
  if (!storageKey) return;
  const stored = localStorage.getItem(storageKey);
  if (stored === lastSaved) return;

  let saved: Partial<CartState> | null = null;
  try {
    saved = JSON.parse(stored ?? 'null');
  } catch {
    // Dữ liệu hỏng: bắt đầu giỏ mới
  }
  useCartStore.setState({ ...emptyCart(), ...saved });
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', syncCart);
  // Điện thoại cho tab nền ngủ, tab đó có thể lỡ sự kiện trên
  window.addEventListener('pageshow', syncCart);
  document.addEventListener('visibilitychange', syncCart);
}

export function openCart(userId: string, storeId: string, migrateLegacy = false) {
  const key = `cart:${userId}:${storeId}`;
  if (key === storageKey) return;

  const legacyKey = `cart:${userId}`;
  const legacy = migrateLegacy ? localStorage.getItem(legacyKey) : null;
  if (legacy) {
    if (!localStorage.getItem(key)) localStorage.setItem(key, legacy);
    localStorage.removeItem(legacyKey);
  }
  storageKey = key;
  lastSaved = undefined;
  syncCart();
}

export function closeCart() {
  syncCart();
  // Lần thanh toán chưa rõ kết quả phải còn đó khi chính người này đăng nhập lại
  if (storageKey && !useCartStore.getState().unconfirmed) localStorage.removeItem(storageKey);
  storageKey = null;
  useCartStore.setState(emptyCart());
}
