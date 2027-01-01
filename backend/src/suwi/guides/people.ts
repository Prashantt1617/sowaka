import type { FeatureGuide } from './index';

export const people: FeatureGuide = {
  key: 'people',
  title: 'People and company details',
  area: 'people',
  covers: 'employees and their profiles, adding, editing or removing a person, departments and designations, reporting managers and the org chart, dashboard access and roles, importing people from a sheet, documents, company details, policy documents, headcount, birthdays and anniversaries, missing details',
  views: ['employees', 'employeeimport', 'peopletasks', 'orgchart', 'usersroles', 'organisation', 'departments', 'designations', 'policies', 'app:profile', 'app:team', 'app:policies'],
  apis: [/^\/admin\/(employees|accesses|account-limit|employee-id|reporting|company|policies)(\/|$)/, /^\/manager(\/|$)/],
  how: [
    'Find a person with search_people (by name, employee ID or email) before acting on them; never guess or make up an id.',
    'A count of people is the tool\'s own total, never a count of the rows shown (lists are cut short).',
    'The same change for two or more people is one bulk call (prepare_bulk_assign), never one call per person.',
    'Someone named who does not exist: ask which person, giving the closest real names; never act on a different one.',
    'Dashboard access is per page; only a dashboard admin can change it.',
    'A profile has the father\'s name: the Employees page\'s search finds people by it, and two people with the same name show "Father: …".',
    'Scanned documents are filed from a profile (File a document), or many at once on People › Import › Documents (files), each matched to a person and a document type by its file name.',
    'On the org chart, plant heads under one manager are one group, Plant heads.',
  ],
  recipes: [
    { ask: 'what does our policy say about X, notice period, dress code, is X allowed as per policy', do: 'policy_search with their question; answer from the sections it returns and name the policy.' },
    { ask: 'give one person the same dashboard access another has', do: 'dashboard_accesses to read the pages the other person has, then prepare_dashboard_access for this person with those pages.' },
    { ask: 'add people from an attached sheet', do: 'prepare_people_import (it reads the sheet in any layout); never ask HR to reformat the file.' },
    { ask: 'move a team to a new manager', do: 'one prepare_bulk_assign call for the reporting manager, picked by their current manager.' },
    { ask: 'a detail of a person no tool shows', do: 'person_details first; if it is not there, dashboard_api GET /admin/employees with find = their name.' },
  ],
  apiNotes: { 'GET /admin/employees': 'everyone in the company with their work details', 'GET /admin/accesses': 'who has dashboard access and to which pages', 'GET /admin/company/profile': 'the company\'s names, filing address and contact emails', 'GET /admin/employees/:userId/details': 'one person\'s documents and details (address, emergency contact, education, ID numbers, bank and PF, uploads) with what is pending or waiting for HR; only when features.employeeDetails is on' },
};
