import { expect, test } from '@playwright/test';

function createWaveFile() {
  const sampleRate = 8000;
  const duration = 2;
  const samples = sampleRate * duration;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    const impulse =
      (index >= 2000 && index < 2080) ||
      (index >= 6000 && index < 6080) ||
      (index >= 10000 && index < 10080);
    bytes.writeInt16LE(impulse ? 24000 : 0, 44 + index * 2);
  }
  return bytes;
}

test('loads audio and supports keyboard transport', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'JSampler' })).toBeVisible();
  await expect(page.locator('.slice-pad')).toHaveCount(23);
  await expect(page.locator('#fileName')).toHaveText(
    'Al Green singing People Get Ready'
  );
  await expect(page.locator('#appStatusText')).toContainText('slices ready', {
    timeout: 15_000
  });
  await expect(page.locator('#gateMode')).toBeChecked();

  await page.keyboard.down('q');
  await expect(page.locator('.slice-pad[data-key="q"]')).toHaveClass(/active/);
  await page.keyboard.up('q');
  await expect(page.locator('.slice-pad[data-key="q"]')).not.toHaveClass(/active/);

  await page.locator('#audioFile').setInputFiles({
    name: 'fixture.wav',
    mimeType: 'audio/wav',
    buffer: createWaveFile()
  });
  await expect(page.locator('#fileName')).toHaveText('fixture.wav');
  await expect(page.locator('#appStatusText')).toContainText('slices ready');

  await page.keyboard.down('q');
  await expect(page.locator('.slice-pad[data-key="q"]')).toHaveClass(/active/);
  await page.keyboard.up('q');
  await expect(page.locator('.slice-pad[data-key="q"]')).not.toHaveClass(/active/);

  await page.locator('#countIn').selectOption('0');
  await page.getByRole('button', { name: '● Record' }).click();
  await page.keyboard.press('q');
  await page.getByRole('button', { name: '■ Stop' }).click();
  await expect(page.locator('#playPattern')).toBeEnabled();
  await page.locator('#playPattern').click();
  await expect(page.locator('#playPattern')).toHaveText('■ Stop');
  await page.locator('#playPattern').click();
  await expect(page.locator('#playPattern')).toHaveText('▶ Play');

  await page.locator('#bpm').focus();
  await page.keyboard.press('q');
  await expect(page.locator('.slice-pad[data-key="q"]')).not.toHaveClass(/active/);
  expect(pageErrors).toEqual([]);
});

test('recovers when the default track cannot be loaded', async ({ page }) => {
  await page.route('**/audio/default-track.mp3', (route) =>
    route.fulfill({ status: 404, body: 'missing' })
  );
  await page.goto('/');
  await expect(page.locator('#fileName')).toHaveText('Default track unavailable');
  await expect(page.locator('#appStatusText')).toHaveText('Choose audio to start');
  await expect(page.locator('.slice-pad').first()).toBeDisabled();

  await page.locator('#audioFile').setInputFiles({
    name: 'fallback.wav',
    mimeType: 'audio/wav',
    buffer: createWaveFile()
  });
  await expect(page.locator('#fileName')).toHaveText('fallback.wav');
  await expect(page.locator('#appStatusText')).toContainText('slices ready');
  await expect(page.locator('.slice-pad').first()).toBeEnabled();
});

test('fits the configured viewport without document overflow', async ({ page }) => {
  await page.goto('/');
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.viewport);
  await expect(page.locator('#waveform')).toBeVisible();
  await expect(page.locator('#timeline')).toBeVisible();
});
