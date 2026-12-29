'use client';
import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { User, LogOut, ChevronDown, GitBranch } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/lib/stores/auth.store';
import { isOwner } from '@/lib/permissions';

const roleLabels: Record<string, string> = {
  owner: 'Chủ cửa hàng',
  staff: 'Nhân viên bán hàng',
  OWNER: 'Chủ cửa hàng',
  MANAGER: 'Quản lý',
  CASHIER: 'Thu ngân',
  STAFF: 'Nhân viên',
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

export function TopBar() {
  const router = useRouter();
  const { user, logout } = useAuthStore();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLogout = async () => {
    try {
      await logout();
      router.push('/login');
    } catch {
      toast.error('Chưa đăng xuất được. Vui lòng kiểm tra mạng rồi thử lại.');
    }
  };

  const displayName = user?.fullName || 'Người dùng';
  const displayRole = user?.role ? (roleLabels[user.role] || user.role) : 'Nhân viên';

  return (
    <header className="relative z-45 h-14 shrink-0 overflow-visible border-b border-gray-200/80 bg-white/80 backdrop-blur-md flex items-center justify-between px-4 lg:px-6">
      {isOwner(user) ? (
        <button
          onClick={() => router.push('/branches')}
          className="flex max-w-[min(42vw,18rem)] items-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-gray-50"
          title="Quản lý chi nhánh"
        >
          <GitBranch className="h-4 w-4 shrink-0 text-[#FF6B35]" />
          <span className="truncate text-sm font-semibold text-gray-700">{user?.store?.name ?? 'Chi nhánh'}</span>
        </button>
      ) : <span />}
      <div className="relative z-[90]" ref={dropdownRef}>
        <button
          onClick={() => setDropdownOpen(!dropdownOpen)}
          className="relative z-[91] flex items-center gap-2 hover:bg-gray-50 rounded-xl p-1 transition-colors"
        >
          <div className="h-8 w-8 bg-gradient-to-br from-[#FF6B35] to-[#FF9046] rounded-full flex items-center justify-center shadow-md shadow-orange-500/25 text-xs font-bold text-white">
            {initials(displayName)}
          </div>
          <div className="hidden sm:block text-left">
            <p className="text-sm font-medium">{displayName}</p>
            <p className="text-xs text-gray-500">{displayRole}</p>
          </div>
          <ChevronDown
            className={`h-4 w-4 text-gray-400 hidden sm:block transition-transform ${
              dropdownOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {dropdownOpen && (
          <div className="absolute right-0 top-full z-[100] mt-2 w-52 rounded-xl border border-gray-100 bg-white py-1.5 shadow-xl shadow-gray-900/10">
            <div className="px-4 py-2 border-b border-gray-100">
              <p className="text-sm font-semibold truncate">{displayName}</p>
              <p className="text-xs text-gray-500">{displayRole}</p>
            </div>
            <button
              onClick={() => {
                setDropdownOpen(false);
                router.push('/profile');
              }}
              className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50 flex items-center gap-2 transition-colors"
            >
              <User className="h-4 w-4 text-gray-500" />
              Tài khoản
            </button>
            <div className="border-t border-gray-100 my-1" />
            <button
              onClick={handleLogout}
              className="w-full text-left px-4 py-2 text-sm hover:bg-red-50 flex items-center gap-2 text-red-600 transition-colors"
            >
              <LogOut className="h-4 w-4" />
              Đăng xuất
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
