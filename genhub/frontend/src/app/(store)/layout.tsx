'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2, WifiOff } from 'lucide-react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { MobileNav } from '@/components/layout/MobileNav';
import { SESSION_EXPIRED_PATH } from '@/lib/api';
import { useAuthStore } from '@/lib/stores/auth.store';
import { canAccessPath, getDefaultAuthorizedPath } from '@/lib/permissions';
import { useOnline } from '@/lib/use-online';

export default function StoreLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isAuthenticated, isRehydrating, rehydrateError, rehydrate } = useAuthStore();
  const online = useOnline();
  const hydrationAttempted = useRef(false);

  useEffect(() => {
    if (isRehydrating) {
      return;
    }

    // Đã đăng nhập ngay trong lần mở này: khi đăng xuất không cần thử khôi phục phiên nữa
    if (user) hydrationAttempted.current = true;

    if (!user && !hydrationAttempted.current) {
      hydrationAttempted.current = true;
      void rehydrate();
      return;
    }

    if (!user && hydrationAttempted.current && !isAuthenticated && !rehydrateError) {
      router.replace(SESSION_EXPIRED_PATH);
      return;
    }

    if (user && !canAccessPath(user, pathname)) {
      router.replace(getDefaultAuthorizedPath(user));
    }
  }, [isAuthenticated, isRehydrating, pathname, rehydrate, rehydrateError, router, user]);
  const ready = !!user && !isRehydrating;

  if (!user && rehydrateError) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <WifiOff className="h-12 w-12 text-gray-300" />
        <div role="alert">
          <h2 className="text-lg font-bold">Chưa mở được cửa hàng</h2>
          <p className="mt-1 text-sm text-gray-500">{rehydrateError}</p>
        </div>
        <button
          onClick={() => void rehydrate()}
          className="bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 px-6 py-2 rounded-lg hover:from-[#F0561D] hover:to-[#FF813A] transition-colors"
        >
          Thử lại
        </button>
      </div>
    );
  }

  if (!ready || (user && !canAccessPath(user, pathname))) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#FF6B35]" />
      </div>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar />
      <div className="flex flex-col flex-1 overflow-hidden">
        <TopBar />
        {!online && (
          <div role="alert" className="flex shrink-0 items-center justify-center gap-2 bg-red-600 px-4 py-2 text-sm font-medium text-white">
            <WifiOff className="h-4 w-4 shrink-0" />
            Mất kết nối mạng. Chưa thể thanh toán cho đến khi có mạng lại.
          </div>
        )}
        <main className="flex-1 overflow-y-auto bg-gradient-to-br from-[#F7F8FA] via-[#F7F8FA] to-[#FDF3EC] p-4 lg:p-6 pb-20 lg:pb-6">
          <div className="animate-fade-in-page">{children}</div>
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
