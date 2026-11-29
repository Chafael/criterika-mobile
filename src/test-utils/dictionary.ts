import type { DictionaryTerm } from '@/data/dictionary-api';

/** Fictitious unlocked term, shaped like the `Term` schema of the contract. */
export function sampleTerm(n: number, overrides: Partial<DictionaryTerm> = {}): DictionaryTerm {
  return {
    id: `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    nombre: `Término ${n}`,
    categoria: 'Ética',
    definicion: `Definición de prueba ${n}.`,
    ejemplo: `Ejemplo de prueba ${n}.`,
    fuenteUrl: null,
    ...overrides,
  };
}

/** A page as `GET /dictionary/terms` returns it. */
export function samplePage(items: DictionaryTerm[], nextCursor: string | null = null) {
  return { items, nextCursor };
}

/** A promise resolved from the test, to keep a request in flight. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
