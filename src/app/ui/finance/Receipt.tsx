import { useState, type ReactNode } from 'react';
import { inlineReceipt, receiptPrefix, receiptTypes, type Receipt } from '../../../core/db/receipts';
import { useApp } from '../context';
import { Button, Input } from '../Controls';
import { feedback } from '../Feedback';

const limit = 2 * 1024 * 1024;

export function ReceiptInput({ label }: { label: string }) {
  const { lang } = useApp();
  const [photo, setPhoto] = useState(false);
  return (
    <>
      <label>
        {label}
        <Input
          type="file"
          name="receipt"
          accept={receiptTypes.join(',')}
          onChange={(e) => setPhoto(!!e.target.files?.[0]?.type.startsWith('image/'))}
        />
      </label>
      {photo && (
        <label>
          <Input type="checkbox" name="compactReceipt" defaultChecked />
          {lang === 'fa'
            ? 'کاهش حجم تصویر · فقط نسخه بهینه ذخیره می‌شود'
            : 'Reduce image size · only the optimized copy is saved'}
        </label>
      )}
    </>
  );
}

async function optimize(file: File): Promise<Blob> {
  if (file.size < 250 * 1024 || !file.type.startsWith('image/') || !window.createImageBitmap) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const copy = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    return copy?.type === 'image/webp' && copy.size > 0 && copy.size < file.size ? copy : file;
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}

export async function encode(file: File, compact: boolean) {
  if (file.size > limit || !receiptTypes.includes(file.type)) throw Error('fileError');
  const data = compact ? await optimize(file).catch(() => file) : file;
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error('fileError'));
    reader.readAsDataURL(data);
  });
}

export function ReceiptLink({ value, children }: { value: string; children: ReactNode }) {
  const {
    services: { db },
    lang,
  } = useApp();
  if (!inlineReceipt.test(value) && !value.startsWith(receiptPrefix)) return <span>{value}</span>;
  async function download() {
    try {
      const blob = value.startsWith(receiptPrefix)
        ? (await db.table<Receipt>('receipts').get(value))?.blob
        : undefined;
      const type = blob?.type ?? inlineReceipt.exec(value)?.[1];
      if (!type || !receiptTypes.includes(type)) throw Error();
      const link = document.createElement('a');
      link.href = blob ? URL.createObjectURL(blob) : value;
      link.download = 'receipt.' + type.split('/')[1];
      link.click();
      if (blob) setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      feedback(lang === 'fa' ? 'پیوست در دسترس نیست' : 'Attachment unavailable', true);
    }
  }
  return (
    <Button type="button" onClick={download}>
      {children}
    </Button>
  );
}
