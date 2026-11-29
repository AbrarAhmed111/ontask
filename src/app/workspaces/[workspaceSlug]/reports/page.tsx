import { ReportsClient } from '@/components/reports/ReportsClient'

// Statistics per member -- focused time, tasks completed, time at work -- for
// a day, week, month or any dates, with charts, an AI "team pulse" and a CSV /
// printable export. Its data is fetched by the client component.
export default function WorkspaceReportsPage() {
  return <ReportsClient />
}
