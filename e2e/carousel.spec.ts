import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import type { CalqoProject, TextLayer } from '../src/lib/schema';

for (const phone of [false, true]) {
  test(
    '10 page LinkedIn carousel ' + (phone ? 'phone' : 'desktop'),
    async ({ page }, info) => {
      if (phone) await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      if (phone) {
        await page.getByRole('button', { name: 'New project' }).click();
        await page.getByRole('radio', { name: 'Blank' }).click();
      }
      await page.getByRole('button', { name: /Instagram square/i }).click();
      await page.evaluate(async (phone) => {
        const load = (path: string) => import('/src/' + path + '.ts');
        const flags = (await load('lib/flags')).useFlagsStore.getState();
        if (phone) {
          Object.defineProperty(navigator, 'canShare', { value: () => true });
          Object.defineProperty(navigator, 'share', {
            value: async (data: ShareData) => {
              document.body.dataset.shared = data.files?.[0].name;
            },
          });
        }
        flags.setFlag('carousel', true);
        flags.setFlag('pdfExport', true);
        const { adoptProject, configureCarousel } = await load(
          'editor/commands/projectCommands',
        );
        const p: CalqoProject = structuredClone(
          (await load('lib/schema/fixture')).fixtureProject,
        );
        p.contentLocales = ['en', 'fr'];
        p.activeContentLocale = 'en';
        p.artboards = Array.from({ length: 10 }, (_, i) => {
          const b = structuredClone(p.artboards[0]);
          b.id = 'page' + i;
          b.name = 'Slide ' + (i + 1);
          b.preset = 'linkedin-carousel';
          b.layers.forEach((l) => (l.id += '-' + i));
          const headline = b.layers[1] as TextLayer;
          headline.text = {
            en: 'Hello {{page}} / {{pages}}',
            fr: 'Été {{page}} / {{pages}}',
          };
          headline.style.fontWeight = i % 2 ? 400 : 700;
          b.background = {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: '#002040' },
              { offset: 1, color: '#6040AA' },
            ],
          };
          return b;
        });
        await adoptProject(p);
        if (phone)
          configureCarousel(
            p.id,
            p.artboards.map((b) => b.id),
            { safe: true, continuous: true },
          );
      }, phone);
      if (!phone) {
        await page.getByRole('tab', { name: 'Layers' }).click();
        await page.locator('summary').filter({ hasText: 'Carousel' }).click();
        await page.getByRole('checkbox', { name: /Extend the first/ }).check();
        await page
          .getByRole('button', { name: 'Group pages', exact: true })
          .click();
        await expect(
          page.locator('summary').filter({ hasText: 'Carousel' }),
        ).toContainText('1 / 10');
      }
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await page.getByText('PDF and carousel slices', { exact: true }).click();
      const download = async (label: RegExp, filename: string) => {
        const pending = page.waitForEvent('download', { timeout: 15000 });
        await page.getByRole('button', { name: label }).click();
        if (phone) {
          const panel = page
            .locator('details')
            .filter({ hasText: 'PDF and carousel slices' });
          await panel
            .getByRole('button', { name: 'Share', exact: true })
            .click();
          await expect(page.locator('body')).toHaveAttribute(
            'data-shared',
            filename.endsWith('.pdf')
              ? 'spring-campaign.pdf'
              : 'spring-campaign-slices.zip',
          );
          await panel.getByRole('button', { name: 'Download file' }).click();
        }
        const file = await pending;
        const path = info.outputPath(filename);
        await file.saveAs(path);
        return readFile(path);
      };
      const start = Date.now();
      const pdf = await download(/Export PDF \(10\)/, 'pages.pdf');
      info.annotations.push({
        type: 'PDF export',
        description: String(Date.now() - start) + ' ms',
      });
      const doc = await PDFDocument.load(pdf);
      expect(doc.getPageCount()).toBe(10);
      const objects = doc.context
        .enumerateIndirectObjects()
        .map(([, object]) => object.toString());
      expect(objects.filter((o) => o.includes('/FontFile2 '))).toHaveLength(2);
      expect(objects.filter((o) => o.includes('/ToUnicode '))).toHaveLength(2);
      if (!phone) {
        await page.getByRole('checkbox', { name: /All languages/ }).check();
        const zip = await download(/Export PDF \(10\)/, 'locales.zip');
        for (const locale of ['en', 'fr'])
          expect(
            zip.includes(Buffer.from(locale + '/spring-campaign.pdf')),
          ).toBe(true);
      }
      const slices = await download(/PNG slices/, 'slices.zip');
      expect(slices.includes(Buffer.from('10-spring-campaign.png'))).toBe(true);
    },
  );
}
