import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { fetchProtectedFile } from '../services/api';
import { Modal } from './Modal';

interface DocumentViewerModalProps {
  file: { id: string; name: string } | null;
  onClose: () => void;
}

export function DocumentViewerModal({ file, onClose }: DocumentViewerModalProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setBlobUrl(null);
      setError(null);
      return;
    }
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);

    fetchProtectedFile(file.id)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.blobUrl);
          return;
        }
        createdUrl = res.blobUrl;
        setBlobUrl(res.blobUrl);
        setMimeType(res.mimeType);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load document.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file]);

  return (
    <Modal
      open={Boolean(file)}
      onClose={onClose}
      title={file?.name ?? 'Document'}
      subtitle="Authorized receipt / payment proof"
      maxWidth="2xl"
    >
      {loading && (
        <div className="py-16 text-center text-sm text-slate-500">Loading document...</div>
      )}
      {error && (
        <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}
      {!loading && !error && blobUrl && (
        <div className="space-y-4">
          <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 flex items-center justify-center min-h-64">
            {mimeType.startsWith('image/') ? (
              <img
                src={blobUrl}
                alt={file?.name ?? 'Receipt'}
                className="max-h-[60vh] w-auto object-contain"
              />
            ) : mimeType === 'application/pdf' ? (
              <iframe
                src={blobUrl}
                title={file?.name ?? 'Receipt PDF'}
                className="w-full h-[60vh]"
              />
            ) : (
              <div className="p-8 text-sm text-slate-600">
                Preview is not available for this file type. Use the download button below.
              </div>
            )}
          </div>
          <div className="flex justify-end">
            <a
              href={blobUrl}
              download={file?.name ?? 'document'}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Download File
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}
