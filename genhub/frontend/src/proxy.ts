import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const publicRoutes = ['/login', '/register', '/forgot-password'];

export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // Same switch as the API, which refuses registration with 403 when it is off
  if (process.env.ALLOW_REGISTRATION === 'false' && pathname.startsWith('/register')) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const refreshToken = request.cookies.get('refreshToken')?.value;

  // The client was told its session is over (SESSION_EXPIRED_PATH in lib/api.ts), but the
  // httpOnly cookie remains. Drop it here, or the redirect below hides the login form.
  // Redirect to a clean URL so that "Back" after the next login does not drop the new cookie.
  if (pathname === '/login' && searchParams.has('expired')) {
    const response = NextResponse.redirect(new URL('/login', request.url));
    response.cookies.delete('refreshToken');
    return response;
  }

  // Do not gate protected routes at the edge by token presence alone.
  // The app shell rehydrates the access token client-side and checks authorization there.
  if (refreshToken && publicRoutes.some((route) => pathname.startsWith(route))) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     */
    '/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)',
  ],
};
