import express from 'express';
import { XMLParser } from 'fast-xml-parser';
import db from '../database.js';
import chalk from 'chalk';
import { sendYouTubeNotification } from './youtubeNotifier.js';
import { registerCinemaRoutes } from './cinemaEngine.js';
import { registerWebPlatform, resolveWebPort, getDashboardBaseUrl } from '../web/server.js';
import { setActiveWebPort, resolvePublicDashboardUrl } from '../web/publicUrl.js';

const app = express();
const xmlParser = new XMLParser({ ignoreAttributes: false });

let clientRef = null;
let webInitialized = false;

export function initWebSub(client) {
  clientRef = client;
  if (webInitialized) return;
  webInitialized = true;
  const port = resolveWebPort();

  // Trust reverse proxy headers (Cloudflare Tunnel / Nginx / Pterodactyl reverse proxy)
  app.set('trust proxy', 1);
  
  // YouTube sends WebSub payloads as application/atom+xml
  app.use(express.text({ type: ['application/atom+xml', 'application/xml', 'text/xml'] }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/youtube/webhook', (req, res) => {
    // Handle YouTube's subscription verification challenge
    const mode = req.query['hub.mode'];
    const topic = req.query['hub.topic'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' || mode === 'unsubscribe') {
      console.log(chalk.green(`[WebSub] Verified ${mode} for topic: ${topic}`));
      return res.status(200).send(challenge);
    }
    
    return res.status(400).send('Bad Request');
  });

  app.post('/youtube/webhook', async (req, res) => {
    // Acknowledge receipt immediately to prevent YouTube retries
    res.status(200).send('OK');

    try {
      const xml = req.body;
      if (!xml) return;

      const jsonObj = xmlParser.parse(xml);
      if (!jsonObj || !jsonObj.feed) return;

      const feed = jsonObj.feed;
      if (feed['at:deleted-entry']) {
        // Ignored: Video was deleted
        return;
      }

      const entry = feed.entry;
      if (!entry) return; // Sometimes it's just an update without entry

      const videoId = entry['yt:videoId'];
      const channelId = entry['yt:channelId'];
      const title = entry.title;
      const author = entry.author?.name || 'Unknown Channel';
      const link = entry.link?.['@_href'] || `https://www.youtube.com/watch?v=${videoId}`;
      const published = entry.published;
      const thumbnail = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;

      // Prevent processing duplicate pings
      if (!videoId || !channelId) return;

      console.log(chalk.blue(`[WebSub] Received push notification for channel ${channelId} (Video: ${videoId})`));

      await processWebSubNotification(channelId, {
        id: videoId,
        title,
        link,
        author,
        pubDate: published,
        thumbnail,
        channelName: author
      });

    } catch (err) {
      console.error('[WebSub] Error processing push notification:', err);
    }
  });

  // Register Athena Cinema HTTP 206 Video Streaming & Responsive Web Theater routes
  registerCinemaRoutes(app);

  // Register Athena Prime Website & Live Control Dashboard (port unified for Pterodactyl/Cloudflare)
  registerWebPlatform(app, client);

  app.listen(port, '0.0.0.0', () => {
    setActiveWebPort(port, null);
    console.log(chalk.green(`[Web] Athena Web Platform, Cinema & WebSub listening on 0.0.0.0:${port} (Initial Base: ${getDashboardBaseUrl()})`));
    // Probe candidate public endpoints and launch Cloudflare Quick Tunnel automatically if inbound port is closed
    resolvePublicDashboardUrl({
      port,
      allowTunnel: process.env.WEBLOGIN_AUTO_TUNNEL !== '0'
    })
      .then((diag) => {
        if (diag.reachable) {
          console.log(chalk.cyan(`[Web] Verified Live Dashboard URL: ${diag.baseUrl} (${diag.source})`));
        } else {
          console.warn(chalk.yellow(`[Web] Live URL unverified (${diag.baseUrl}, source=${diag.source}). Run !weblogin status or set DASHBOARD_BASE_URL.`));
        }
      })
      .catch((err) => {
        console.warn(chalk.yellow(`[Web] Public URL resolution error: ${err?.message || err}`));
      });
  }).on('error', (err) => {
    setActiveWebPort(port, err?.message || 'listen failed');
    console.error(chalk.red(`[Web] Failed to bind 0.0.0.0:${port}:`), err.message);
  });
}

async function processWebSubNotification(channelId, latestVideo) {
  if (!clientRef) return;

  const guilds = Object.keys(db.cache.guilds || {});
  for (const guildId of guilds) {
    const notifiers = db.getYouTubeNotifiers(guildId);
    if (!notifiers || notifiers.length === 0) continue;
    
    const guild = clientRef.guilds.cache.get(guildId)
      || await clientRef.guilds.fetch(guildId).catch(() => null);
    if (!guild) continue;

    for (const notifier of notifiers) {
      if (notifier.youtubeId === channelId) {
        if (!notifier.recentVideoIds) {
          notifier.recentVideoIds = notifier.lastVideoId ? [notifier.lastVideoId] : [];
        }

        if (!notifier.recentVideoIds.includes(latestVideo.id)) {
          const sent = await sendYouTubeNotification(clientRef, guild, notifier, latestVideo, false);
          if (sent) {
            db.updateYouTubeNotifier(guildId, notifier.youtubeId, notifier.discordChannelId, latestVideo.id);
          }
        }
      }
    }
  }
}

/**
 * Send a Subscribe or Unsubscribe request to YouTube's PubSubHubbub Hub.
 */
export async function manageWebSubSubscription(channelId, mode = 'subscribe') {
  const baseUrl = process.env.WEBSUB_URL;
  if (!baseUrl) return false;

  const callbackUrl = `${baseUrl}/youtube/webhook`;
  const topic = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;

  try {
    const params = new URLSearchParams();
    params.append('hub.callback', callbackUrl);
    params.append('hub.topic', topic);
    params.append('hub.verify', 'async');
    params.append('hub.mode', mode);

    const response = await fetch('https://pubsubhubbub.appspot.com/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    if (!response.ok) {
      console.error(`[WebSub] Hub returned error: ${response.status} ${response.statusText}`);
      return false;
    }

    return true;
  } catch (error) {
    console.error(`[WebSub] Failed to send ${mode} request:`, error);
    return false;
  }
}
