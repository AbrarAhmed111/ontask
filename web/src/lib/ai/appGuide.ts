import { PLACES, type PlaceId } from '@/lib/ai/places'
import type { References } from '@/lib/ai/references'
import type { WorkspaceRole } from '@/types/workspace'

// How OnTask works, for Ask OnTask: what a person with this role can do in this
// workspace, and where. The assistant knows nothing else about the app, so a
// button that is renamed or moved has to change here as well (appGuide.test.ts
// checks the places and the names in quotes).
//
// {place} becomes a reference to one of PLACES, and the page a button.

export type GuideFor = {
  role: WorkspaceRole
  isPersonal: boolean
  hasEvents: boolean
}

type Entry = {
  text: string
  // For whom. Everybody when left out.
  when?: (who: GuideFor) => boolean
}

const shared = (who: GuideFor) => !who.isPersonal
const personal = (who: GuideFor) => who.isPersonal
const owner = (who: GuideFor) => shared(who) && who.role === 'owner'
const admin = (who: GuideFor) => shared(who) && who.role !== 'member'
const member = (who: GuideFor) => shared(who) && who.role === 'member'
const manages = (who: GuideFor) => who.isPersonal || who.role !== 'member'
const events = (who: GuideFor) => who.hasEvents

export const GUIDE: Entry[] = [
  // Tasks
  {
    text: 'Add a task: {tasks}, "Add task", or press C on any page. Name, people, priority and due date are on top; "More options" has reminders, repeating, labels and planned time.',
  },
  {
    text: 'Open a task: click its name. In the panel its name, people, dates and description can be changed in place, next to notes and activity.',
  },
  {
    text: 'Finish a task: click the circle before its name. With several people on it, each finishes their own part.',
  },
  {
    text: 'Work on a task: Start runs its timer, Pause stops it. One task at a time in a workspace. Only people on the task can start it.',
  },
  {
    text: 'Reminders: give a task a due date, then choose when to be reminded under "More options".',
  },
  {
    text: 'Repeating tasks: daily, every weekday, weekly or monthly. Finishing one creates the next.',
  },
  {
    text: 'Delete a task: point at it in a list and use the bin, or open it. Deleted work can be put back for 30 days under "Recently deleted" in {general}.',
  },
  {
    text: 'See tasks as a board, list, calendar, timeline or workload: the View switch at the top of {tasks}. Filters can be kept under "Saved views".',
  },
  {
    text: 'Change many tasks at once: choose them in the list of {tasks}.',
  },
  {
    text: 'Notes: in a task\'s panel. "Only you" keeps a note private; the others can be read by everybody in the workspace.',
  },
  {
    text: "Order of work: in a task's panel, choose which tasks it waits for.",
  },
  {
    text: 'Blocked work: in the task\'s panel "Report a blocker" says what is in the way and can mention people. The people on the task or those mentioned can resolve it.',
    when: shared,
  },
  {
    text: 'Templates: in an open task or Goal, the "Save as a template" button; choose it again when adding a task or a Goal.',
  },
  // Goals and projects
  {
    text: 'Goals: a bigger result with its own tasks and steps, on {overview}, "New goal". Progress is the share of its tasks that are done. "Suggest" on a Goal proposes tasks.',
  },
  {
    text: 'Projects: {projects}, "New project". A project groups Goals and has people, updates, files and a health. Clients are invited by email on the project\'s page and see only that project.',
    when: shared,
  },
  // Personal
  {
    text: 'My day: {today} shows what is late or due today in all your workspaces, next to a timeline for setting time aside. {my-tasks} lists every open task you are on.',
    when: personal,
  },
  {
    text: 'Daily Todo: a private list for today and tomorrow on top of {overview}. What is not done moves to the next day.',
    when: personal,
  },
  {
    text: 'The Personal Workspace is private, only for you, and can not be left or deleted. Work with others happens in a shared workspace: "New workspace" on the page with all workspaces.',
    when: personal,
  },
  // People
  {
    text: 'Invite somebody: "Invite" at the top, or {members}. They get an email and have to accept.',
    when: admin,
  },
  {
    text: 'Invite somebody: "Invite" at the top, if you are allowed to. If it is not there, ask the Owner or an Admin.',
    when: member,
  },
  {
    text: 'Roles: one Owner, Admins, and Members. What Members can do is set in {team-access}; for one person, "Access" in the menu next to them on {members}.',
    when: admin,
  },
  {
    text: 'What you may do here is decided by the Owner and the Admins; {team-access} shows it.',
    when: member,
  },
  {
    text: 'Remove somebody from the workspace: "Remove" in the menu next to them on {members}.',
    when: admin,
  },
  {
    text: 'Leave this workspace: {general}, "Leave" at the bottom. You lose access to its tasks.',
    when: who => shared(who) && who.role !== 'owner',
  },
  {
    text: 'Leave this workspace: as the Owner you first have to hand it over to somebody else, with "Hand over" in {team-access}. Then you can leave in {general}.',
    when: owner,
  },
  {
    text: 'Delete this workspace: {general}, "Delete" at the bottom. It deletes everything for everybody and can not be undone.',
    when: owner,
  },
  {
    text: 'Delete this workspace: only the Owner can.',
    when: who => shared(who) && who.role !== 'owner',
  },
  // Talking
  {
    text: 'Messages: {inbox}, or the round button in the corner. There are direct messages, groups and the General conversation with everybody.',
    when: shared,
  },
  {
    text: 'Daily Updates: on {daily-updates} everybody writes what they did, what comes next and what is in the way.',
    when: shared,
  },
  {
    text: 'Ideas: write one down on {ideas}, "New idea", and turn it into work later.',
  },
  {
    text: 'Events: {events}, "New event", with reminders and repeating.',
    when: events,
  },
  // Reports
  {
    text: 'Reports: {reports} shows a day, week, month or any dates with a summary, numbers and charts. "Export CSV" saves them as a file.',
  },
  {
    text: 'The Daily Report, the Weekly Report and the AI features are turned on and off in {reports-ai}.',
    when: manages,
  },
  {
    text: 'The Daily Report and the AI features are turned on and off by the Owner or an Admin.',
    when: member,
  },
  // Settings
  {
    text: 'Name, time zone, colour and labels of the workspace: {general}.',
    when: manages,
  },
  {
    text: 'Name, time zone and colour of the workspace: {general}. Only the Owner and Admins change them.',
    when: member,
  },
  {
    text: 'Notifications by push, email and in the browser: {notifications}. They are your own and count in every workspace.',
  },
  { text: 'Dark mode and sounds: {preferences}.' },
  { text: 'Google Calendar: connect it in {integrations}.', when: personal },
  {
    text: 'Slack, GitHub and Google Calendar: {integrations}. Slack and GitHub are connected by the Owner or an Admin.',
    when: shared,
  },
  {
    text: 'Tracking development tasks with GitHub is an extra module: {modules}.',
    when: admin,
  },
  {
    text: 'Events on or off for the workspace: {events-settings}.',
    when: admin,
  },
  {
    text: 'Your name, photo, job title and working hours: "My profile" in the menu under your picture, at the top right. Logging out and deleting your account are there as well.',
  },
  {
    text: 'Search everything and move around: Ctrl+K (Command+K on a Mac), or the search button.',
  },
  {
    text: 'Another workspace: "Workspaces" at the top left, or Ctrl+K and "Switch workspace".',
  },
  { text: 'A tour of the workspace: {guidance}.' },
  {
    text: 'Not in OnTask: a logo for a workspace, tasks as an Excel file, importing tasks, invoices, habits, and changes made without a connection.',
  },
  {
    text: 'Ask OnTask (this chat) sees what you can see here. It can not read messages, notes, files or other workspaces. It can prepare a new task, another due date, who is on a task, or finishing one; you decide.',
  },
]

// The guide as the model reads it. Adds the places it names to `refs`.
export function guideText(who: GuideFor, refs: References): string {
  return GUIDE.filter(entry => entry.when?.(who) ?? true)
    .map(
      ({ text }) =>
        `- ${text.replace(
          /\{([a-z-]+)\}/g,
          (_, id: PlaceId) => `[[${refs.add('place', id, PLACES[id].name)}]]`,
        )}`,
    )
    .join('\n')
}
