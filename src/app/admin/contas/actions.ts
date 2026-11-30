'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { safeNext } from '@/lib/validation';

function back(form: FormData, msg: string): never {
  const to = safeNext(String(form.get('back') ?? ''), '/admin/contas');
  const base = to.startsWith('/admin/contas') ? to : '/admin/contas';
  const u = new URL(base, 'http://x');
  u.searchParams.set('msg', msg);
  redirect(`${u.pathname}?${u.searchParams}`);
}

/** Banir (motivo obrigatório, prazo em dias ou sem prazo) ou desfazer o banimento. Só o dono. */
export async function ownerAccountAction(form: FormData) {
  const supabase = await createClient();
  const user = z.string().uuid().safeParse(form.get('user'));
  if (!user.success) back(form, 'Conta inválida.');
  revalidatePath('/admin/contas');
  if (form.get('op') === 'desbanir') {
    const { error } = await supabase.rpc('owner_unban_account', { p_user: user.data });
    back(form, error ? 'Não foi possível desfazer o banimento.' : 'Banimento desfeito. A pessoa já pode entrar de novo.');
  }
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length < 5) back(form, 'Escreva o motivo do banimento (pelo menos 5 letras).');
  const days = Number(form.get('days') ?? 0);
  const { error } = await supabase.rpc('owner_ban_account', { p_user: user.data, p_reason: reason, p_days: Number.isFinite(days) && days > 0 ? Math.round(days) : null });
  if (error) back(form, error.message.includes('cannot_ban') ? 'Esta conta não pode ser banida.' : 'Não foi possível banir agora.');
  back(form, 'Conta banida. As sessões abertas foram encerradas e o motivo ficou no histórico.');
}
