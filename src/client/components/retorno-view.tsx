import { api } from "../api.ts";
import { useAsync } from "../lib/use-async.ts";
import { usePlano } from "../lib/plano.tsx";
import { Cabecalho, Cartao, Corpo, Esqueleto, Lista } from "./ui.tsx";
import { Cadeado } from "./cadeado.tsx";

interface ClienteRetorno {
  nome: string;
  telefone: string;
  dias_sem_visita: number;
  mensagem?: string;
  whatsapp_link?: string;
}

export function RetornoView() {
  const { plano } = usePlano();
  const liberado = plano?.recursos.horaDeVoltar === true;
  const carga = useAsync(async () => {
    if (!liberado) return [] as ClienteRetorno[];
    const d = await api<{ clientes?: ClienteRetorno[]; lista?: ClienteRetorno[] }>("GET", "/api/owner/retencao");
    return d.clientes ?? d.lista ?? [];
  }, [liberado]);
  const lista = carga.data ?? [];

  if (!plano) return <Esqueleto linhas={2} />;
  if (!liberado) {
    return (
      <section>
        <Cabecalho titulo="Hora de voltar" detalhe="Quem trocou pneu e está na hora do rodízio." />
        <Cadeado
          titulo="A lista de retorno abre no plano pago"
          texto="O histórico por placa continua aberto. A lista com a mensagem pronta, para chamar quem sumiu, fica no plano pago."
          preco={plano.proposta.planoMensal}
        />
      </section>
    );
  }

  return (
    <section>
      <Cabecalho titulo="Hora de voltar" detalhe="Cliente sem visita no prazo combinado em Ajustes." />
      <Corpo
        carregando={carga.carregando}
        erro={carga.erro}
        onTentar={carga.recarregar}
        vazio={!carga.carregando && !carga.erro && lista.length === 0}
        vazioTitulo="Ninguém na lista"
        vazioTexto="Quando um cliente ficar o tempo combinado sem voltar, o nome aparece aqui, com o WhatsApp pronto."
      >
        <Lista>
          {lista.map((c) => (
            <Cartao key={c.telefone}>
              <p class="text-heading">{c.nome}</p>
              <p class="text-caption">{c.dias_sem_visita} dias sem visita · {c.telefone}</p>
              {c.mensagem ? <p class="text-body mt-2 text-text-secondary">{c.mensagem}</p> : null}
              {c.whatsapp_link ? (
                <a class="btn-primary mt-3" href={c.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
              ) : null}
            </Cartao>
          ))}
        </Lista>
      </Corpo>
    </section>
  );
}
