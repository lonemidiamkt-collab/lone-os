// Formata datas cruas (ISO) só para exibição na ficha do cliente.
// "2026-12-19T13:00:00+00:00" -> "19/12/2026 13:00" (no fuso do navegador)
// "2026-12-19"                -> "19/12/2026" (sem conversão de fuso)
// Qualquer outro texto (ex.: "19/12/2026, 10:00:00" já formatado) volta como veio.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

const dateTimeFmt = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit",
});

export function formatDisplayDate(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  const v = String(value).trim();
  const d = DATE_ONLY.exec(v);
  if (d) return `${d[3]}/${d[2]}/${d[1]}`;
  if (ISO_DATETIME.test(v)) {
    // Meia-noite UTC exata costuma ser "só data" salva como timestamp: mostra só a data
    if (/^\d{4}-\d{2}-\d{2}T00:00(:00)?(\.0+)?(Z|\+00:?00)?$/.test(v)) {
      const [y, m, dd] = v.slice(0, 10).split("-");
      return `${dd}/${m}/${y}`;
    }
    const parsed = new Date(v);
    if (!isNaN(parsed.getTime())) return dateTimeFmt.format(parsed).replace(",", "");
  }
  return v;
}
