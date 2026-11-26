import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { provideRouter } from '@angular/router';
import { AuthService } from './services/auth.service';
import { PokemonService } from './services/pokemon.service';
import { of } from 'rxjs';
import { signal } from '@angular/core';

describe('App', () => {
  let mockAuthService: any;
  let mockPokemonService: any;

  beforeEach(async () => {
    mockAuthService = {
      user: signal(null),
      isAuthenticated: signal(false),
      excludedTrainers: signal([]),
      logout: () => {},
      refreshToken: () => of({}),
    };

    mockPokemonService = {
      pokemon: signal([]),
      getTrainers: () => of([]),
    };

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: mockAuthService },
        { provide: PokemonService, useValue: mockPokemonService },
      ]
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.navbar-brand span')?.textContent).toContain('POKEDEX');
  });
});
