import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { appRoutes } from './app.routes';

@Component({ selector: 'pl-stub', template: '' })
class Stub {}

describe('app routes (LAN-04)', () => {
  it('sends /planes to the plans section of the landing', async () => {
    const routes = appRoutes
      .filter((route) => route.path === '' || route.path === 'planes')
      .map(({ loadComponent, ...route }) => (loadComponent ? { ...route, component: Stub } : route));
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/planes');
    expect(TestBed.inject(Router).url).toBe('/#planes');
  });
});
