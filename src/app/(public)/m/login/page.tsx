import LoginPage from '@/app/login/page';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Sign In | OpsKnight',
  description: 'Sign in to OpsKnight mobile incident operations.',
  robots: {
    index: false,
    follow: false,
  },
};

type SearchParams = {
  callbackUrl?: string;
  error?: string;
  password?: string;
  sessionRevoked?: string;
  reason?: string;
  ref?: string;
  notified?: string;
};

/**
 * Mobile and installed PWA login surface. Authenticates using canonical auth
 * security policies while ensuring the post-login destination defaults to /m.
 */
export default async function MobileLoginPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  return <LoginPage searchParams={searchParams} defaultCallbackUrl="/m" />;
}
