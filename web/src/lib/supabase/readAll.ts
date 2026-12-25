// PostgREST returns at most this many rows per request by default, and says
// nothing when it leaves some out.
export const PAGE_SIZE = 1000

type Page = { data: unknown[] | null; error: unknown }

// Every row of a query, page by page. The query needs a stable order (end it
// with a unique column), or rows can be missed between pages.
export async function readAll<Row>(
  page: (from: number, to: number) => PromiseLike<Page>,
): Promise<{ data: Row[]; error: unknown }> {
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error || !data) return { data: [], error: error ?? 'no data' }
    rows.push(...(data as Row[]))
    if (data.length < PAGE_SIZE) return { data: rows, error: null }
  }
}
