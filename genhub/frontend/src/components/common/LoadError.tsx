import { AlertTriangle } from 'lucide-react';

interface LoadErrorProps {
  title: string;
  message: string;
  onRetry: () => void;
}

export function LoadError({ title, message, onRetry }: LoadErrorProps) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-16 text-center">
      <AlertTriangle className="mb-3 h-8 w-8 text-red-500" />
      <p className="font-medium text-red-600">{title}</p>
      <p className="mt-1 text-sm text-gray-500">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-lg bg-[#FF6B35] px-6 py-2 text-sm font-medium text-white hover:bg-[#F0561D]"
      >
        Thử lại
      </button>
    </div>
  );
}
