'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

export default function AdminRecruitersRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/admin/users?role=recruiter');
  }, [router]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[50vh] space-y-3">
      <Loader2 className="w-8 h-8 text-primary animate-spin" />
      <p className="text-xs text-[#66788A]">Redirecting to Recruiter Management in User Directory...</p>
    </div>
  );
}
