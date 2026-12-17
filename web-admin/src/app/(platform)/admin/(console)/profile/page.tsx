'use client';

import { useAuth } from '@/application/contexts/auth-context';
import { ProfileEmail, ProfileSurface } from '@/components/profile/profile-surface';

export default function PlatformProfilePage() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <ProfileSurface key={user.id} name={user.name} email={user.email}>
      <ProfileEmail email={user.email} verified={user.emailVerified} />
    </ProfileSurface>
  );
}
