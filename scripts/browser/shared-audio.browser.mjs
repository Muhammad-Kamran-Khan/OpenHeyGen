import { button, createVideo, expect, test } from './fixtures.mjs';

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream=display-media-type=browser', '--use-fake-ui-for-media-stream'] } });

async function open(page) {
  await page.addInitScript(() => {
    localStorage.setItem('ov.settings', JSON.stringify({ theme: 'dark' }));
    window.captureTracks = [];
    window.recorderTracks = [];
    window.mediaRequests = [];
    window.sharedAudioUnavailable = false;

    const media = navigator.mediaDevices;
    const display = media.getDisplayMedia.bind(media);
    media.getDisplayMedia = async options => {
      window.mediaRequests.push(['display', options]);
      const stream = await display(options);
      if (options.audio && window.sharedAudioUnavailable) {
        for (const track of stream.getAudioTracks()) {
          track.stop();
          stream.removeTrack(track);
        }
      } else if (options.audio && stream.getAudioTracks().length === 0) {
        // Supply deterministic tab audio when the virtual display does not expose one.
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const output = context.createMediaStreamDestination();
        oscillator.connect(output);
        oscillator.start();
        const track = output.stream.getAudioTracks()[0];
        if (track) {
          stream.addTrack(track);
          track.addEventListener('ended', () => {
            oscillator.stop();
            void context.close();
          }, { once: true });
        }
      }
      window.captureTracks.push(...stream.getTracks());
      return stream;
    };

    const microphone = media.getUserMedia.bind(media);
    media.getUserMedia = async options => {
      window.mediaRequests.push(['microphone', options]);
      const stream = await microphone(options);
      window.captureTracks.push(...stream.getTracks());
      return stream;
    };

    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (...args) {
      window.recorderTracks.push(this.stream.getTracks().map(track => track.kind).sort());
      return start.apply(this, args);
    };
  });
  await page.goto('./');
  await createVideo(page, 'Showing the apple harvest.');
  await button(page, 'Screen Recorder').click();
  await expect(button(page, 'Record screen')).toBeVisible();
}

const tracksEnded = page => page.evaluate(() => window.captureTracks.length > 0 && window.captureTracks.every(track => track.readyState === 'ended'));

test('shared audio and microphone are mixed into one recorded audio track', async ({ page }) => {
  await open(page);
  await page.getByRole('switch', { name: 'Include microphone' }).check();
  await page.getByRole('switch', { name: 'Include shared audio' }).check();
  await button(page, 'Record screen').click();
  await expect(button(page, 'Stop and review')).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText(/0:01|0:02/);

  expect(await page.evaluate(() => window.mediaRequests)).toEqual([
    ['display', { video: true, audio: true }],
    ['microphone', { audio: true, video: false }],
  ]);
  expect(await page.evaluate(() => window.recorderTracks)).toEqual([['audio', 'video']]);

  await button(page, 'Stop and review').click();
  await expect(page.getByLabel('Recording preview')).toBeVisible();
  await expect.poll(() => tracksEnded(page)).toBe(true);
});

test('continues with video when the selected display has no shared audio', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.sharedAudioUnavailable = true; });
  await page.getByRole('switch', { name: 'Include shared audio' }).check();
  await button(page, 'Record screen').click();
  await expect(button(page, 'Stop and review')).toBeVisible();
  await expect(page.getByText(/Shared audio is unavailable for this selection/)).toBeVisible();
  expect(await page.evaluate(() => window.recorderTracks)).toEqual([['video']]);

  await button(page, 'Stop and review').click();
  await expect(page.getByText(/recording was saved without it/)).toBeVisible();
  await expect.poll(() => tracksEnded(page)).toBe(true);
});
