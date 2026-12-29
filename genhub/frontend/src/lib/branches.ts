import { useCartStore } from '@/lib/stores/cart.store';

export interface Branch {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  plan?: string;
}

interface BranchContext {
  homeId: string;
  selectedId?: string;
}

const CONTEXT_KEY = 'genhub:branch-context';

function readBranchContext(): BranchContext | null {
  if (typeof window === 'undefined') return null;
  const value = sessionStorage.getItem(CONTEXT_KEY);
  if (!value) return null;
  try {
    return JSON.parse(value) as BranchContext;
  } catch {
    return null;
  }
}

export function selectedBranchId() {
  return readBranchContext()?.selectedId;
}

export function setBranchContext(homeId: string, activeId: string) {
  sessionStorage.setItem(CONTEXT_KEY, JSON.stringify({
    homeId,
    selectedId: activeId === homeId ? undefined : activeId,
  }));
}

export function clearBranchContext() {
  sessionStorage.removeItem(CONTEXT_KEY);
}

export function switchBranch(id: string) {
  const context = readBranchContext();
  if (!id || !context) throw new Error('Vui lòng tải lại để chọn chi nhánh.');
  const activeId = context.selectedId ?? context.homeId;
  if (id !== activeId && useCartStore.getState().unconfirmed) {
    throw new Error('Hãy xác nhận đơn POS đang chờ trước khi đổi chi nhánh.');
  }
  setBranchContext(context.homeId, id);
  window.location.assign('/dashboard');
}
