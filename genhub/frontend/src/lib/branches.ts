import { useCartStore } from '@/lib/stores/cart.store';

export interface Branch {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  plan?: string;
}

const STORE_KEY = 'genhub:store';

// Người dùng và cửa hàng mà trang này đang hiện. Mọi yêu cầu phải theo bộ nhớ này: sessionStorage
// đổi khi vào cửa hàng khác rồi bấm Quay lại, token đổi khi tab khác đăng nhập người khác.
let shown: { userId: string; storeId: string } | null = null;

export function selectedBranchId() {
  if (typeof window === 'undefined') return null;
  return shown?.storeId ?? sessionStorage.getItem(STORE_KEY);
}

export function shownUserId() {
  return shown?.userId;
}

export function setBranchContext(userId: string, storeId: string) {
  shown = { userId, storeId };
  sessionStorage.setItem(STORE_KEY, storeId);
}

export function clearBranchContext() {
  shown = null;
  sessionStorage.removeItem(STORE_KEY);
}

if (typeof window !== 'undefined') {
  // Mở lại bằng nút Quay lại: tải lại trang sau đó phải ở nguyên cửa hàng đang hiện
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && shown) sessionStorage.setItem(STORE_KEY, shown.storeId);
  });
}

export function switchBranch(id: string) {
  if (id !== shown?.storeId && useCartStore.getState().unconfirmed) {
    throw new Error('Hãy xác nhận đơn POS đang chờ trước khi đổi chi nhánh.');
  }
  // Không đổi `shown`: trang này còn hiện cửa hàng cũ cho tới khi trang mới mở
  sessionStorage.setItem(STORE_KEY, id);
  window.location.assign('/dashboard');
}
