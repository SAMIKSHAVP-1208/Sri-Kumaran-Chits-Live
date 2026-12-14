import { Loader2 } from 'lucide-react';

export function FullPageLoader({ message = 'Checking your session...' }: { message?: string }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#F4F6F9] px-6 text-center">
      <div className="w-11 h-11 rounded-full bg-white border border-slate-200 shadow-xs flex items-center justify-center mb-3">
        <Loader2 className="w-5 h-5 text-blue-700 animate-spin" />
      </div>
      <p className="text-sm font-semibold text-slate-800">Sri Kumaran Chits</p>
      <p className="text-xs text-slate-500 mt-1">{message}</p>
    </div>
  );
}
