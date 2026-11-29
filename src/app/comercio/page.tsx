import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Comércio' };

/** Comércio: o módulo completo (lojas e produtos) chega na próxima atualização. Por enquanto, explica e aponta caminhos. */
export default function Comercio() {
  return (
    <div className="mx-auto max-w-xl post p-6" data-testid="comercio-em-breve">
      <h1 className="text-2xl text-stone-900">Comércio</h1>
      <p className="mt-2 text-stone-700">Em breve você vai poder anunciar o que vende e achar quem vende perto de você, com loja verificada.</p>
      <p className="mt-2 text-stone-700">Enquanto isso, divulgue o seu negócio na comunidade.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/publicar?tipo=dia_a_dia" className="btn-primary min-h-11 px-4">Publicar na comunidade</Link>
        <Link href="/comunidade" className="btn-outline min-h-11 px-4">Ver a comunidade</Link>
      </div>
    </div>
  );
}
