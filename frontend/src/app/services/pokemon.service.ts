import { Injectable, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of } from 'rxjs';
import { io, Socket } from 'socket.io-client';
import { ToastService } from './toast.service';

export interface TrainerStatus {
    name: string;
    shiny?: boolean;
    perfect?: boolean;
    lucky?: boolean;
    xxl?: boolean;
    xxs?: boolean;
    maleHundo?: boolean;
    femaleHundo?: boolean;
    unknownHundo?: boolean;
    costume?: boolean;
    shadow?: boolean;
    purified?: boolean;
}

export interface Trainer {
    _id: string;
    name: string;
    role: string;
}

export interface Pokemon {
    _id?: string;
    dex: number;
    dexGroup?: string;
    name: string;
    candy: string;
    region: string;
    costumeName?: string;
    formName?: string;
    image?: string;
    imageShiny?: string;
    shinyDex?: boolean;
    perfectDex?: boolean;
    releaseShiny?: boolean;
    luckyDex?: boolean;
    xxlDex?: boolean;
    xxsDex?: boolean;
    release?: boolean;
    mainDex?: boolean;
    male?: boolean;
    female?: boolean;
    shadow?: boolean;
    mega?: boolean;
    gmaxDex?: boolean;
    dmax?: boolean;
    costume?: string;
    costumeNumber?: number;
    releaseDate?: string;
    releaseShinyDate?: string;
    legendary?: boolean;
    ultraBeast?: boolean;
    trainer?: TrainerStatus[];
    shadowDex?: boolean;
    purifiedDex?: boolean;
}

@Injectable({
    providedIn: 'root'
})
export class PokemonService {
    private apiUrl = '/api/pokemon';
    private trainerUrl = '/api/trainers';
    private socket: Socket;

    // Using signal for state management
    private _pokemon = signal<Pokemon[]>([]);
    public pokemon = this._pokemon.asReadonly();

    constructor(private http: HttpClient, private toastService: ToastService) {
        // Use window.location.origin for socket in production/same-port
        this.socket = io();
        this.setupSocketListeners();
        this.loadInitialData();
    }

    private setupSocketListeners() {
        this.socket.on('pokemonCreated', (newPokemon: Pokemon) => {
            this._pokemon.update(current => [...current, newPokemon]);
        });

        this.socket.on('pokemonUpdated', (updatedPokemon: Pokemon) => {
            this._pokemon.update(current => {
                const index = current.findIndex(p => p._id === updatedPokemon._id);
                if (index !== -1) {
                    const newArray = [...current];
                    newArray[index] = updatedPokemon;
                    return newArray;
                }
                return current;
            });
        });

        this.socket.on('pokemonDeleted', (id: string) => {
            this._pokemon.update(current => current.filter(p => p._id !== id));
        });
    }

    private loadInitialData() {
        this.http.get<Pokemon[]>(this.apiUrl).subscribe({
            next: data => this._pokemon.set(data),
            error: (err) => {
                console.error('[PokemonService] Failed to load Pokemon data', err);
                this.toastService.show('Error', 'Could not load Pokemon data. Please check that the API server is running.', { classname: 'bg-danger text-light' });
            }
        });
    }

    getAllPokemon(params: any = {}): Observable<Pokemon[]> {
        return this.http.get<Pokemon[]>(this.apiUrl, { params });
    }

    getGroupedPokemon(params: any = {}): Observable<any[]> {
        return this.http.get<any[]>(`${this.apiUrl}/grouped`, { params });
    }

    create(pokemon: Pokemon): Observable<Pokemon> {
        return this.http.post<Pokemon>(this.apiUrl, pokemon);
    }

    update(id: string, pokemon: Pokemon): Observable<Pokemon> {
        return this.http.put<Pokemon>(`${this.apiUrl}/${id}`, pokemon);
    }

    delete(id: string): Observable<any> {
        return this.http.delete(`${this.apiUrl}/${id}`);
    }

    getTrainers(): Observable<Trainer[]> {
        return this.http.get<Trainer[]>(this.trainerUrl).pipe(
            catchError(err => {
                console.error('[PokemonService] Failed to load trainers', err);
                return of([]);
            })
        );
    }
}
