import { APP_NAME, CONTACT_EMAIL } from '@/config/brand';
export const metadata = { title: 'Aviso de privacidade' };

export default function Privacidade() {
  return (
    <article className="prose mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">Aviso de privacidade</h1>
      <p className="text-sm text-stone-600">Versão do piloto — revisar com o responsável jurídico antes do lançamento.</p>
      <section>
        <h2 className="text-lg font-bold">O que coletamos e por quê</h2>
        <ul className="list-inside list-disc space-y-1">
          <li><strong>E-mail e senha</strong>: para entrar na conta, confirmar o e-mail e recuperar a senha. O e-mail não aparece em perfis.</li>
          <li><strong>Cadastro (todas as contas)</strong>: nome completo, nome público, celular com WhatsApp e bairro de Campo Grande. Usamos para identificar quem está do outro lado, mostrar o que está perto de você, evitar golpes e saber quem contratou quem. O nome completo e o celular não aparecem no app; o celular só é mostrado para outra pessoa depois que vocês dois aceitarem o contato. Guardamos a data em que você aceitou os Termos e este aviso.</li>
          <li><strong>Prestadores — dados públicos</strong>: nome profissional, foto, serviços, descrição, fotos de trabalhos e região atendida.</li>
          <li><strong>Prestadores — dados privados</strong>: telefone/WhatsApp (usado só para gerar o link “Chamar no WhatsApp”, sem exibir o número), endereço de referência (não exibido) e, quando a coleta estiver habilitada pela operação, CPF guardado cifrado, usado apenas para a finalidade informada no formulário.</li>
          <li><strong>Vagas de emprego</strong>: cargo, empresa ou nome de quem contrata e a descrição da vaga ficam visíveis para quem tem conta enquanto a vaga está aberta (30 dias, renováveis). Sem conta, aparecem só o cargo e a quantidade de vagas.</li>
          <li><strong>Denúncias</strong>: motivo e detalhes, para moderação.</li>
          <li><strong>Segurança</strong>: um código derivado do IP (não o IP em si) para limitar abusos no contato.</li>
          <li><strong>Contagem de visitas</strong>: usamos o Vercel Web Analytics para saber quantas pessoas visitam cada página, sem cookies e sem identificar quem você é. Isso nos ajuda a melhorar o app.</li>
        </ul>
      </section>
      <section id="curriculos">
        <h2 className="text-lg font-bold">Currículos e candidaturas</h2>
        <ul className="list-inside list-disc space-y-1">
          <li><strong>O que enviamos</strong>: ao se candidatar, seu nome, e-mail, WhatsApp (se informar), mensagem e currículo em PDF vão <strong>somente para quem publicou a vaga</strong>, com a sua autorização (consentimento, LGPD art. 7º, I). Nada disso aparece em páginas públicas e a moderação também não tem acesso aos currículos.</li>
          <li><strong>Onde fica</strong>: o PDF é guardado em área privada de armazenamento, e o download só é liberado para você e para quem publicou a vaga.</li>
          <li><strong>Por quanto tempo</strong>: até você retirar a candidatura (o arquivo é apagado na hora), até quem publicou excluir a vaga, ou no máximo 90 dias depois que a vaga encerra, quando apagamos automaticamente.</li>
          <li><strong>Banco de currículos</strong>: se você deixar o currículo sem escolher uma vaga, ele fica visível só para contas com vaga aberta publicada aqui (a administração não consulta). Você pode ocultar ou apagar quando quiser; ele vence em 6 meses (salvar de novo renova) e, vencido há mais de 30 dias, é apagado.</li>
          <li><strong>Quem publica a vaga</strong> se compromete a usar os currículos só para aquela seleção, sem repassar a terceiros, e a não cobrar nada dos candidatos.</li>
        </ul>
      </section>
      <section>
        <h2 className="text-lg font-bold">Necessidade</h2>
        <p>Seguimos o princípio da necessidade da LGPD (art. 6º, III): coletamos o mínimo para o serviço funcionar. A coleta do CPF fica desligada até que a operação defina e registre a finalidade.</p>
      </section>
      <section>
        <h2 className="text-lg font-bold">Seus direitos</h2>
        <p>Você pode editar seus dados no painel, retirar candidaturas em <a className="underline" href="/minhas-candidaturas">Minhas candidaturas</a> e excluir sua conta e todos os dados (inclusive currículos enviados e recebidos) em <a className="underline" href="/conta">Minha conta</a>. Lá também dá para baixar uma cópia de tudo o que guardamos sobre você (“Baixar meus dados”).</p>
      </section>
      {CONTACT_EMAIL && (
        <section>
          <h2 className="text-lg font-bold">Contato</h2>
          <p>Dúvidas sobre seus dados ou pedidos sobre privacidade: <a className="underline" href={`mailto:${CONTACT_EMAIL}`} data-testid="privacy-contact">{CONTACT_EMAIL}</a>.</p>
        </section>
      )}
      <p className="text-sm text-stone-600">{APP_NAME} · Piloto Campo Grande–MS</p>
    </article>
  );
}
