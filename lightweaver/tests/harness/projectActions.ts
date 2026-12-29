import type { Locator, Page } from '@playwright/test';

// New project, Save project and Export live on the Home screen the top bar's
// Projects button opens. Specs that used to press the top-bar buttons open
// Home first. Export is "Save a copy to computer…" (the old Download backup).
export type ProjectAction = 'New project' | 'Save project' | 'Export project';

export async function browserRecordIds(page: Page, { fill = false } = {}) {
  return page.evaluate(async fill => {
    const library = await import('/src/lib/projectStorage.js');
    if (fill) {
      const { createDefaultProject } = await import('/src/lib/projectModel.js');
      for (let i = library.listProjectLibraryRecords().length; i < library.PROJECT_LIBRARY_LIMIT; i++) {
        const project = { ...createDefaultProject(), id: 'original-' + i, name: 'Original ' + i };
        library.saveProjectLibraryRecord(library.createProjectLibraryRecord(project));
      }
    }
    return library.listProjectLibraryRecords().map(record => record.id);
  }, fill);
}

export async function openProjectsPanel(page: Page) {
  const panel = page.getByRole('dialog', { name: 'Projects' });
  if (!(await panel.isVisible())) await page.getByTestId('topbar-brand').click();
  return panel;
}

export function projectActionButton(page: Page, action: ProjectAction) {
  const panel = page.getByRole('dialog', { name: 'Projects' });
  if (action === 'Export project') {
    return panel.getByRole('region', { name: 'Project file' }).getByRole('button', { name: /^Save (a copy|card copy) to computer/ });
  }
  return panel.getByRole('button', { name: action, exact: true });
}

export async function projectAction(page: Page, action: ProjectAction) {
  await openProjectsPanel(page);
  await projectActionButton(page, action).click();
}

// A project card's actions live behind its "More" button on Home. `scope` is
// the page (one card on screen) or a locator for one card.
export async function chooseProjectAction(scope: Page | Locator, action: string) {
  const more = scope.getByRole('button', { name: /^More for / }).first();
  await more.click();
  await more.page().getByRole('menuitem', { name: action, exact: true }).click();
}

// The actions a card's menu offers, read without choosing any.
export async function projectActionsOf(scope: Page | Locator) {
  const more = scope.getByRole('button', { name: /^More for / }).first();
  await more.click();
  const page = more.page();
  const names = await page.getByRole('menuitem').allTextContents();
  await page.keyboard.press('Escape');
  return names.map(name => name.trim());
}
