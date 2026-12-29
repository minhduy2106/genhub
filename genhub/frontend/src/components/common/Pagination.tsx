interface PaginationProps {
  meta: { total: number; page: number; totalPages: number };
  onPageChange: (page: number) => void;
}

export function Pagination({ meta, onPageChange }: PaginationProps) {
  const buttonClass =
    'rounded-lg border bg-white px-3 py-2 text-gray-600 hover:bg-orange-50/50 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm text-gray-500">
      <span>
        Trang {meta.page}/{Math.max(1, meta.totalPages)} · Tổng {meta.total}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onPageChange(meta.page - 1)}
          disabled={meta.page <= 1}
          className={buttonClass}
        >
          Trang trước
        </button>
        <button
          type="button"
          onClick={() => onPageChange(meta.page + 1)}
          disabled={meta.page >= meta.totalPages}
          className={buttonClass}
        >
          Trang sau
        </button>
      </div>
    </div>
  );
}
