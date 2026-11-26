import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PokemonList } from './pokemon-list';
import { PokemonService } from '../../services/pokemon.service';
import { AuthService } from '../../services/auth.service';
import { of } from 'rxjs';
import { signal } from '@angular/core';

describe('PokemonList', () => {
  let component: PokemonList;
  let fixture: ComponentFixture<PokemonList>;
  let mockPokemonService: any;
  let mockAuthService: any;

  beforeEach(async () => {
    mockPokemonService = {
      pokemon: signal([]),
      getTrainers: () => of([]),
    };

    mockAuthService = {
      user: signal(null),
      excludedTrainers: signal([]),
      isAuthenticated: signal(false),
    };

    await TestBed.configureTestingModule({
      imports: [PokemonList],
      providers: [
        { provide: PokemonService, useValue: mockPokemonService },
        { provide: AuthService, useValue: mockAuthService },
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(PokemonList);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
