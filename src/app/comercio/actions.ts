'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { commerceError } from '@/lib/commerce-shared';

/** "Tenho interesse": avisa o lojista. O contato só aparece se ele aceitar. */
export async function showInterest(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const supabase = await createClient();
  const { error } = await supabase.rpc('product_interest', { p_product: id });
  redirect(`/comercio/produto/${id}?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : 'ok=interesse'}`);
}

/** Denúncia em um toque (com motivo). A equipe vê na aba Comércio. */
export async function reportProduct(form: FormData) {
  const id = z.string().uuid().parse(form.get('produto'));
  const reason = z.enum(['proibido', 'golpe', 'falso', 'ofensivo', 'outro']).safeParse(form.get('motivo'));
  if (!reason.success) redirect(`/comercio/produto/${id}?erro=${encodeURIComponent('Escolha o motivo da denúncia.')}#denunciar`);
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_product', { p_product: id, p_reason: reason.data, p_details: String(form.get('detalhes') ?? '').slice(0, 500) });
  redirect(`/comercio/produto/${id}?${error ? `erro=${encodeURIComponent(commerceError(error.message))}` : 'ok=denuncia'}#denunciar`);
}
