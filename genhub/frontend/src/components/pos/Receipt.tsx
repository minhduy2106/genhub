'use client';

import { useState } from 'react';
import { Printer, Share2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { renderReceiptToBlob } from '@/lib/utils/receipt-image';

export interface ReceiptItem {
  name: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ReceiptPayment {
  method: string;
  amount: number;
}

export interface ReceiptData {
  orderCode: string;
  createdAt: string;
  items: ReceiptItem[];
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  payments: ReceiptPayment[];
  changeAmount: number;
  customerName?: string | null;
  customerPhone?: string | null;
  storeName?: string;
  storeAddress?: string | null;
  storePhone?: string | null;
  invoiceFooter?: string;
}

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Tiền mặt',
  card: 'Thẻ',
  bank_transfer: 'Chuyển khoản',
};

function paymentLabel(method: string): string {
  return PAYMENT_LABEL[method] ?? method;
}

function fmtVND(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount) + 'đ';
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${min}`;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildPrintHTML(data: ReceiptData): string {
  const store = data.storeName ?? 'TINHUB POS';
  const footer = data.invoiceFooter?.trim() || 'Cảm ơn quý khách! Hẹn gặp lại.';

  const row = (label: string, value: string) =>
    `<div class="row"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;

  const items = data.items
    .map(
      (it, i) => `
      <div class="item">
        <div class="row"><span>${i + 1}. ${esc(it.name)}</span><b>${fmtVND(it.lineTotal)}</b></div>
        <div class="muted">${it.quantity} × ${fmtVND(it.unitPrice)}</div>
      </div>`,
    )
    .join('');

  // Không đặt bề rộng cố định: giấy 58mm sẽ bị cắt mất phần bên phải
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"/><title>Hóa đơn ${esc(data.orderCode)}</title>
<style>
@page{margin:0}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;font-size:12px;width:100%;max-width:80mm;margin:0 auto;padding:3mm;color:#111;background:#fff;line-height:1.5;overflow-wrap:anywhere}
.header,.footer{text-align:center}
.store-name{font-size:18px;font-weight:700}
.muted,.footer{font-size:11px;color:#555}
.sep{border:none;border-top:1px dashed #999;margin:8px 0}
.row{display:flex;justify-content:space-between;gap:8px;padding:1px 0}
.row>:last-child{text-align:right;flex-shrink:0;max-width:65%}
.item{padding:2px 0;break-inside:avoid}
.grand-total{font-size:16px;font-weight:700;border-top:2px solid #111;padding-top:6px;margin-top:4px}
</style></head><body>
<div class="header">
  <div class="store-name">${esc(store)}</div>
  ${data.storeAddress ? `<div class="muted">${esc(data.storeAddress)}</div>` : ''}
  ${data.storePhone ? `<div class="muted">ĐT: ${esc(data.storePhone)}</div>` : ''}
  <div class="muted">HÓA ĐƠN BÁN HÀNG</div>
</div>
<hr class="sep"/>
${row('Mã đơn', data.orderCode)}
${row('Ngày', fmtDate(data.createdAt))}
${data.customerName ? row('Khách hàng', data.customerName) : ''}
${data.customerPhone ? row('SĐT', data.customerPhone) : ''}
<hr class="sep"/>
${items}
<hr class="sep"/>
${row('Tạm tính', fmtVND(data.subtotal))}
${data.discountAmount > 0 ? row('Giảm giá', `-${fmtVND(data.discountAmount)}`) : ''}
<div class="row grand-total"><span>TỔNG CỘNG</span><span>${fmtVND(data.totalAmount)}</span></div>
<hr class="sep"/>
${data.payments.map((p) => row(paymentLabel(p.method), fmtVND(p.amount))).join('')}
${data.changeAmount > 0 ? row('Tiền thừa', fmtVND(data.changeAmount)) : ''}
<hr class="sep"/>
<div class="footer">${esc(footer)}</div>
</body></html>`;
}

interface ReceiptProps {
  data: ReceiptData;
  onClose: () => void;
}

export default function Receipt({ data, onClose }: ReceiptProps) {
  const storeName = data.storeName ?? 'TINHUB POS';
  const [exporting, setExporting] = useState(false);

  // Xuất hóa đơn thành ảnh: chia sẻ thẳng (Zalo/Messenger) trên điện thoại,
  // hoặc tải file trên máy tính. Ổn định hơn window.print() trên mobile.
  const handleShareImage = async () => {
    setExporting(true);
    try {
      const blob = await renderReceiptToBlob(data);
      const file = new File([blob], `hoa-don-${data.orderCode}.png`, {
        type: 'image/png',
      });

      const canShareFile =
        typeof navigator !== 'undefined' &&
        !!navigator.canShare &&
        navigator.canShare({ files: [file] });

      if (canShareFile) {
        await navigator.share({
          files: [file],
          title: `Hóa đơn ${data.orderCode}`,
          text: `Hóa đơn ${data.orderCode} - ${storeName}`,
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        a.click();
        URL.revokeObjectURL(url);
        toast.success('Đã lưu ảnh hóa đơn vào máy');
      }
    } catch (err) {
      // Người dùng bấm hủy hộp chia sẻ → không phải lỗi
      if ((err as Error)?.name !== 'AbortError') {
        toast.error('Không tạo được ảnh hóa đơn. Vui lòng thử lại.');
      }
    } finally {
      setExporting(false);
    }
  };

  const handlePrint = () => {
    const html = buildPrintHTML(data);
    const existing = document.getElementById('receipt-print-frame');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'receipt-print-frame';
    iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:0;height:0;border:none;';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) return;
    doc.open();
    doc.write(html);
    doc.close();

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        // Trả bàn phím lại cho trang, không thì mã quét ngay sau khi in sẽ rơi vào khung in
        iframe.blur();
        setTimeout(() => iframe.remove(), 2000);
      }
    };
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-full w-full max-w-sm flex-col rounded-2xl bg-white shadow-2xl">
        {/* Receipt preview */}
        <div className="overflow-y-auto p-5 space-y-3">
          <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
            Đơn hàng đã được tạo thành công.
          </div>

          {/* Header */}
          <div className="text-center">
            <h2 className="text-lg font-bold tracking-wide">{storeName}</h2>
            {data.storeAddress && <p className="text-xs text-gray-500">{data.storeAddress}</p>}
            {data.storePhone && <p className="text-xs text-gray-500">ĐT: {data.storePhone}</p>}
            <p className="text-xs text-gray-400 mt-0.5">HÓA ĐƠN BÁN HÀNG</p>
          </div>

          <div className="border-t border-dashed border-gray-300" />

          {/* Order info */}
          <div className="text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-500">Mã đơn</span>
              <span className="font-semibold">{data.orderCode}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Ngày</span>
              <span>{fmtDate(data.createdAt)}</span>
            </div>
            {data.customerName && (
              <div className="flex justify-between">
                <span className="text-gray-500">Khách hàng</span>
                <span className="font-medium">{data.customerName}</span>
              </div>
            )}
            {data.customerPhone && (
              <div className="flex justify-between">
                <span className="text-gray-500">SĐT</span>
                <span>{data.customerPhone}</span>
              </div>
            )}
          </div>

          <div className="border-t border-dashed border-gray-300" />

          {/* Items */}
          <div className="space-y-2">
            {data.items.map((item, i) => (
              <div key={`${item.name}-${i}`} className="text-sm">
                <div className="flex justify-between">
                  <span className="font-medium">{i + 1}. {item.name}</span>
                  <span className="font-semibold ml-2 whitespace-nowrap">{fmtVND(item.lineTotal)}</span>
                </div>
                <div className="text-xs text-gray-400 ml-4">
                  {item.quantity} × {fmtVND(item.unitPrice)}
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-dashed border-gray-300" />

          {/* Totals */}
          <div className="text-sm space-y-1">
            <div className="flex justify-between text-gray-500">
              <span>Tạm tính</span>
              <span>{fmtVND(data.subtotal)}</span>
            </div>
            {data.discountAmount > 0 && (
              <div className="flex justify-between text-red-500">
                <span>Giảm giá</span>
                <span>-{fmtVND(data.discountAmount)}</span>
              </div>
            )}
          </div>

          <div className="flex justify-between items-center font-bold text-lg border-t-2 border-gray-800 pt-2">
            <span>TỔNG CỘNG</span>
            <span className="text-[#FF6B35]">{fmtVND(data.totalAmount)}</span>
          </div>

          <div className="border-t border-dashed border-gray-300" />

          {/* Payments */}
          <div className="text-sm space-y-1">
            {data.payments.map((p, i) => (
              <div key={`${p.method}-${i}`} className="flex justify-between">
                <span className="text-gray-500">{paymentLabel(p.method)}</span>
                <span className="font-medium">{fmtVND(p.amount)}</span>
              </div>
            ))}
            {data.changeAmount > 0 && (
              <div className="flex justify-between font-semibold">
                <span>Tiền thừa</span>
                <span>{fmtVND(data.changeAmount)}</span>
              </div>
            )}
          </div>

          <div className="border-t border-dashed border-gray-300" />

          <p className="text-center text-xs text-gray-400">
            {data.invoiceFooter?.trim() || 'Cảm ơn quý khách! Hẹn gặp lại.'}
          </p>
        </div>

        {/* Action buttons */}
        <div className="shrink-0 p-4 border-t space-y-2">
          <button
            onClick={handleShareImage}
            disabled={exporting}
            className="w-full py-2.5 bg-gradient-to-r from-[#FF6B35] to-[#FF9046] text-white shadow-md shadow-orange-500/25 rounded-xl font-medium hover:from-[#F0561D] hover:to-[#FF813A] transition-colors text-sm flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            {exporting ? 'Đang tạo ảnh...' : 'Gửi / Lưu hóa đơn'}
          </button>
          <div className="flex gap-2">
            <button
              onClick={handlePrint}
              className="flex-1 py-2.5 border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors text-sm flex items-center justify-center gap-2"
            >
              <Printer className="h-4 w-4" />
              In
            </button>
            <button
              onClick={onClose}
              className="flex-1 py-2.5 border border-[#FF6B35] text-[#FF6B35] rounded-xl font-medium hover:bg-orange-50 transition-colors text-sm"
            >
              Đơn mới
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
