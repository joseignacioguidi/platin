import { inject } from '@angular/core';
import { Route, Router } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './core/auth/auth.guards';
import { onboardingGuard, onboardingReady } from './features/onboarding/onboarding.guard';

export const appRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./landing/landing-page').then((m) => m.LandingPage),
  },
  {
    // LAN-04: the plans are a section of the landing now; old links keep working.
    path: 'planes',
    redirectTo: () => inject(Router).createUrlTree(['/'], { fragment: 'planes' }),
  },
  {
    path: 'ingresar',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'registro',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/register-page').then((m) => m.RegisterPage),
  },
  {
    // Rendered in the browser: it refreshes with the cookie the API just set (AUTH-06).
    path: 'auth/listo',
    title: 'Ingresando · platin',
    loadComponent: () => import('./features/auth/auth-done-page').then((m) => m.AuthDonePage),
  },
  {
    // AUTH-05: the onboarding, full screen (outside the shell).
    path: 'app/bienvenida/:paso',
    title: 'Bienvenida · platin',
    canActivate: [authGuard, onboardingReady],
    loadComponent: () =>
      import('./features/onboarding/onboarding-page').then((m) => m.OnboardingPage),
  },
  { path: 'app/bienvenida', pathMatch: 'full', redirectTo: 'app/bienvenida/cuentas' },
  {
    path: 'app',
    canActivate: [authGuard, onboardingGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    loadChildren: () => import('./app-area.routes').then((m) => m.appAreaRoutes),
  },
  {
    path: 'admin',
    canActivate: [adminGuard],
    loadComponent: () => import('./features/admin/admin-layout').then((m) => m.AdminLayout),
    loadChildren: () => import('./features/admin/admin.routes').then((m) => m.adminRoutes),
  },
  { path: '**', redirectTo: '' },
];
