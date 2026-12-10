import { useEffect, useState } from "preact/hooks";
import { textoErro } from "../api.ts";

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    setErro("");
    load()
      .then((valor) => {
        if (!ativo) return;
        setData(valor);
        setCarregando(false);
      })
      .catch((e: unknown) => {
        if (!ativo) return;
        setErro(textoErro(e));
        setCarregando(false);
      });
    return () => {
      ativo = false;
    };
    // A função `load` é a do render em que as deps mudam.
  }, [nonce, ...deps]);

  return {
    data,
    erro,
    carregando,
    recarregar: () => setNonce((n) => n + 1),
  };
}
