'use client';

import { useState } from 'react';
import { CERTIFICATE_MAX_BYTES, CERTIFICATE_SIZE_ERROR, CERTIFICATE_TYPE_ERROR } from '@/lib/awards/certificate';

/** 证书上传小框（只收 PNG）。选错格式或太大会当场提示，服务器仍会再检查一次 */
export default function CertificateInput({ onChange, error }: { onChange: (file: File | null) => void; error?: string }) {
  const [local, setLocal] = useState<string | null>(null);
  const message = local ?? error;
  return (
    <div>
      <label className="block text-sm font-medium mb-1" htmlFor="certificate">Certificate (optional, PNG, max 2 MB)</label>
      <input
        id="certificate"
        type="file"
        accept="image/png,.png"
        className="block w-full rounded-lg border border-dashed border-line bg-surface p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-subtle file:px-3 file:py-1.5 file:text-fg"
        aria-invalid={!!message}
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          const why = !file ? null : file.type !== 'image/png' ? CERTIFICATE_TYPE_ERROR : file.size > CERTIFICATE_MAX_BYTES ? CERTIFICATE_SIZE_ERROR : null;
          setLocal(why);
          if (why) e.target.value = '';
          onChange(why ? null : file);
        }}
      />
      {message && <p role="alert" className="text-sm text-red-300 mt-1">{message}</p>}
    </div>
  );
}
