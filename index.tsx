import { GoogleGenAI } from "@google/genai";
import JSZip from 'jszip';

// This app does not use the Gemini API, but the import is kept for boilerplate consistency.

// Déclarez APP_CONFIG pour TypeScript
declare global {
    interface Window {
        APP_CONFIG?: {
            PROXY_URL?: string;
            X_ACCOUNT_HANDLE?: string;
            // BEARER_TOKEN is no longer used client-side
        };
    }
}
const AppConfig = window.APP_CONFIG || {};


type Tweet = {
    id: string;
    text: string;
    created_at: string;
    attachments?: {
        media_keys: string[];
    };
};

type Media = {
    media_key: string;
    type: 'photo' | 'video' | 'animated_gif';
    url?: string;
};

type TweetWithPhoto = {
    text: string;
    photoUrl: string;
    createdAt: string;
    mediaKey: string;
};

document.addEventListener('DOMContentLoaded', () => {
    // --- DOM Elements ---
    const handleInput = document.getElementById('handle') as HTMLInputElement;
    const proxyUrlInput = document.getElementById('proxy-url') as HTMLInputElement;
    const startDateInput = document.getElementById('start-date') as HTMLInputElement;
    const endDateInput = document.getElementById('end-date') as HTMLInputElement;
    const excludeRetweetsCheckbox = document.getElementById('exclude-retweets') as HTMLInputElement;
    const excludeRepliesCheckbox = document.getElementById('exclude-replies') as HTMLInputElement;
    const fetchButton = document.getElementById('fetch-button') as HTMLButtonElement;
    const progressBar = document.getElementById('progress-bar') as HTMLDivElement;
    const statusMessage = document.getElementById('status-message') as HTMLSpanElement;
    const counter = document.getElementById('counter') as HTMLSpanElement;
    const logElement = document.getElementById('log') as HTMLPreElement;
    const logDetails = document.querySelector('details') as HTMLDetailsElement;
    const resultsSection = document.getElementById('results-section') as HTMLElement;
    const gallery = document.getElementById('gallery') as HTMLDivElement;
    const resultsControls = document.getElementById('results-controls') as HTMLDivElement;
    const actionableErrorDiv = document.getElementById('actionable-error-message') as HTMLDivElement;
    const rateLimitOverlay = document.getElementById('rate-limit-overlay') as HTMLDivElement;
    const countdownTimer = document.getElementById('countdown-timer') as HTMLParagraphElement;


    // --- State ---
    let isFetching = false;
    
    // --- Config Loading ---
    const loadConfig = () => {
        if (AppConfig.PROXY_URL) {
            proxyUrlInput.value = AppConfig.PROXY_URL;
        }
        if (AppConfig.X_ACCOUNT_HANDLE) {
            handleInput.value = AppConfig.X_ACCOUNT_HANDLE;
        }
        // BEARER_TOKEN is no longer loaded from config
    };

    // --- Functions ---
    const log = (message: string, type: 'INFO' | 'ERROR' | 'SUCCESS' = 'INFO') => {
        const timestamp = new Date().toLocaleTimeString();
        logElement.textContent += `[${timestamp}] [${type}] ${message}\n`;
        logElement.scrollTop = logElement.scrollHeight;
    };

    const updateProgress = (percentage: number) => {
        progressBar.style.width = `${percentage}%`;
    };

    const setFetchingState = (fetching: boolean) => {
        isFetching = fetching;
        fetchButton.disabled = fetching;
        fetchButton.textContent = fetching ? 'Fetching...' : 'Fetch Photos';
        handleInput.disabled = fetching;
        proxyUrlInput.disabled = fetching;
        startDateInput.disabled = fetching;
        endDateInput.disabled = fetching;
        excludeRetweetsCheckbox.disabled = fetching;
        excludeRepliesCheckbox.disabled = fetching;
    };
    
    const resetUI = () => {
        logElement.textContent = '';
        statusMessage.textContent = 'Ready to start.';
        counter.textContent = '';
        updateProgress(0);
        gallery.innerHTML = '<p class="placeholder">Your photos will appear here after fetching.</p>';
        resultsControls.innerHTML = '';
        resultsSection.style.display = 'none';
        actionableErrorDiv.style.display = 'none';
    };

    const sanitizeTextForTxt = (text: string) => {
        return text.replace(/(\r\n|\n|\r)/gm, " ").replace(/\s+/g, ' ').trim();
    };

    const triggerDownload = (content: string | Blob, filename: string, mimeType: string) => {
        const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const displayResults = (photos: TweetWithPhoto[]) => {
        if (photos.length === 0) {
            gallery.innerHTML = '<p class="placeholder">No photos found for the selected criteria.</p>';
            return;
        }

        gallery.innerHTML = '';
        resultsControls.innerHTML = '';
        let tweetsTxtContent = '';
        const padding = Math.max(4, String(photos.length).length);

        photos.forEach((photo, index) => {
            const fileNumber = String(index + 1).padStart(padding, '0');
            const filename = `${fileNumber}.jpg`;
            
            // Add to gallery
            const a = document.createElement('a');
            a.href = photo.photoUrl;
            a.download = filename;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            
            const img = document.createElement('img');
            img.src = photo.photoUrl;
            img.alt = `Photo from tweet: ${photo.text.substring(0, 50)}...`;
            img.loading = 'lazy';
            a.appendChild(img);
            gallery.appendChild(a);

            // Add to txt file content
            tweetsTxtContent += `${filename}: ${sanitizeTextForTxt(photo.text)}\n`;
        });
        
        // --- Button 1: Download tweets.txt ---
        const downloadTxtButton = document.createElement('button');
        downloadTxtButton.textContent = 'Download tweets.txt';
        downloadTxtButton.onclick = () => {
            triggerDownload(tweetsTxtContent, 'tweets.txt', 'text/plain;charset=utf-8');
            log('tweets.txt file generated and downloaded.', 'SUCCESS');
        };
        resultsControls.appendChild(downloadTxtButton);

        // --- Button 2: Download All Photos (.zip) ---
        const downloadZipButton = document.createElement('button');
        downloadZipButton.textContent = 'Download All Photos (.zip)';
        downloadZipButton.onclick = async () => {
            downloadZipButton.disabled = true;
            downloadZipButton.textContent = 'Preparing...';
            log('Starting ZIP creation process...', 'INFO');

            try {
                const zip = new JSZip();
                zip.file('tweets.txt', tweetsTxtContent);

                for (let i = 0; i < photos.length; i++) {
                    const photo = photos[i];
                    const fileNumber = String(i + 1).padStart(padding, '0');
                    const filename = `${fileNumber}.jpg`;
                    
                    downloadZipButton.textContent = `Fetching ${i + 1}/${photos.length}...`;

                    try {
                        // Fetch the image data. Note: The request goes directly to the image host (e.g., pbs.twimg.com)
                        // This relies on the host allowing cross-origin requests, which it typically does for images.
                        const response = await fetch(photo.photoUrl);
                        if (!response.ok) {
                            log(`Failed to fetch image ${filename} (URL: ${photo.photoUrl}). Skipping.`, 'ERROR');
                            continue;
                        }
                        const blob = await response.blob();
                        zip.file(filename, blob);
                    } catch (e) {
                        log(`Error fetching image ${filename}: ${e instanceof Error ? e.message : String(e)}`, 'ERROR');
                    }
                }

                downloadZipButton.textContent = 'Generating ZIP...';
                const zipBlob = await zip.generateAsync({ type: "blob" });

                const handle = handleInput.value.trim().replace(/^@/, '') || 'photos';
                triggerDownload(zipBlob, `x_photos_${handle}.zip`, 'application/zip');
                log('ZIP file generated and downloaded successfully.', 'SUCCESS');

            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                log(`Failed to create ZIP file: ${errorMessage}`, 'ERROR');
                statusMessage.textContent = 'Error creating ZIP file.';
            } finally {
                downloadZipButton.disabled = false;
                downloadZipButton.textContent = 'Download All Photos (.zip)';
            }
        };
        resultsControls.appendChild(downloadZipButton);
    };

    const showRateLimitCountdown = (durationMs: number): Promise<void> => {
        return new Promise(resolve => {
            rateLimitOverlay.style.display = 'flex';
            let remaining = Math.ceil(durationMs / 1000);

            const updateTimer = () => {
                const minutes = Math.floor(remaining / 60);
                const seconds = remaining % 60;
                countdownTimer.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            };
            
            updateTimer();

            const intervalId = setInterval(() => {
                remaining--;
                if (remaining >= 0) {
                    updateTimer();
                } else {
                    clearInterval(intervalId);
                    rateLimitOverlay.style.display = 'none';
                    log('Rate limit window reset. Resuming fetch...', 'SUCCESS');
                    resolve();
                }
            }, 1000);
        });
    };

    const fetchWithRetry = async (url: string, options: RequestInit, maxRetries = 5) => {
        let errorRetries = 0;
        while (errorRetries < maxRetries) {
            try {
                const response = await fetch(url, options);

                if (response.status === 429) { // Rate limit
                    const resetTimestamp = response.headers.get('x-rate-limit-reset');
                    if (resetTimestamp) {
                        const resetTime = parseInt(resetTimestamp, 10) * 1000;
                        const waitTime = resetTime - Date.now();

                        if (waitTime > 0 && waitTime < 900000) { // < 15 minutes
                            log('Rate limit hit. Waiting for API to reset. A countdown will appear.', 'INFO');
                            await showRateLimitCountdown(waitTime);
                            continue; // Retry the request without incrementing error count
                        }
                    }
                    // If header is missing or wait time is too long, stop.
                    log('Rate limit hit. The API is temporarily unavailable. Please wait 15 minutes and try again.', 'ERROR');
                    throw new Error('RATE_LIMIT_HARD_STOP');
                }

                if (!response.ok) {
                    const errorText = await response.text();
                    if (response.status === 403) {
                         try {
                            const jsonError = JSON.parse(errorText);
                            if (jsonError.title === 'Client Forbidden' || jsonError.reason === 'client-not-enrolled') {
                                throw new Error('X_API_CLIENT_FORBIDDEN');
                            }
                         } catch (e) { /* Not a JSON error from X, proceed with generic error */ }
                    }
                    if (response.status === 401) { // Unauthorized
                        throw new Error('X_API_UNAUTHORIZED');
                    }
                    throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`);
                }
                return response.json();
            } catch (error) {
                 if (error instanceof TypeError && error.message.toLowerCase().includes('failed to fetch')) {
                    throw new Error('CORS_ERROR');
                 }
                 // Non-retriable errors
                 if (error instanceof Error && ['CORS_ERROR', 'X_API_CLIENT_FORBIDDEN', 'RATE_LIMIT_HARD_STOP', 'X_API_UNAUTHORIZED'].includes(error.message)) {
                    throw error;
                }
                
                errorRetries++;
                if (errorRetries >= maxRetries) throw error;
                log(`Request failed (attempt ${errorRetries}). Retrying...`, 'ERROR');
                await new Promise(res => setTimeout(res, (2 ** errorRetries) * 1000));
            }
        }
        throw new Error('Failed to fetch after multiple retries.');
    };

    const runDemo = async () => {
        setFetchingState(true);
        resultsSection.style.display = 'block';
        logDetails.open = true;
        log('DEMO MODE ACTIVATED. Using sample data.', 'INFO');
        
        const mockPhotos: TweetWithPhoto[] = [
            { text: "Exploring the new features of our latest API. It's faster and more powerful than ever! #developer #API", photoUrl: "https://picsum.photos/seed/dev1/800/600", createdAt: "2023-10-26T10:00:00.000Z", mediaKey: "demo_1" },
            { text: "A beautiful sunset captured during our team offsite. #worklife #nature", photoUrl: "https://picsum.photos/seed/nature2/800/600", createdAt: "2023-10-26T18:30:00.000Z", mediaKey: "demo_2" },
            { text: "Just released a new open-source library. Check it out on GitHub! #opensource #coding", photoUrl: "https://picsum.photos/seed/code3/800/600", createdAt: "2023-10-27T11:20:00.000Z", mediaKey: "demo_3" },
            { text: "Whiteboard session for the next big feature. Exciting things are coming!", photoUrl: "https://picsum.photos/seed/work4/800/600", createdAt: "2023-10-28T14:05:00.000Z", mediaKey: "demo_4" },
            { text: "Our team at the annual developer conference. #DevConf2023", photoUrl: "https://picsum.photos/seed/conf5/800/600", createdAt: "2023-10-29T09:45:00.000Z", mediaKey: "demo_5" },
            { text: "The perfect cup of coffee to start a day of coding. ☕️ #developerlife", photoUrl: "https://picsum.photos/seed/coffee6/800/600", createdAt: "2023-10-30T08:00:00.000Z", mediaKey: "demo_6" },
        ];

        statusMessage.textContent = 'Fetching tweets...';
        await new Promise(res => setTimeout(res, 500));
        updateProgress(30);
        log('Simulating fetching page 1...');
        counter.textContent = `${mockPhotos.length} tweets found...`;
        await new Promise(res => setTimeout(res, 800));
        updateProgress(70);
        log('Simulating fetching page 2...');
        await new Promise(res => setTimeout(res, 500));
        updateProgress(100);
        statusMessage.textContent = 'Processing data...';
        log(`Fetch complete. Total tweets found: ${mockPhotos.length}.`, 'SUCCESS');
        
        log(`Processing complete. Found ${mockPhotos.length} unique photos.`, 'SUCCESS');
        statusMessage.textContent = `Done! Found ${mockPhotos.length} photos.`;
        counter.textContent = ``;

        displayResults(mockPhotos);
        setFetchingState(false);
    };

    const handleFetch = async () => {
        resetUI();
        
        // --- Validation & Demo Mode Check ---
        const handle = handleInput.value.trim().replace(/^@/, '');
        if (handle.toLowerCase() === 'googledevs') {
            runDemo();
            return;
        }

        const proxyUrl = proxyUrlInput.value.trim();
        const startDate = startDateInput.value;
        const endDate = endDateInput.value;

        if (!handle || !proxyUrl || !startDate || !endDate) {
            logDetails.open = true;
            log('Please fill all required fields.', 'ERROR');
            statusMessage.textContent = 'Error: Missing required fields.';
            return;
        }

        if (new Date(startDate) > new Date(endDate)) {
            logDetails.open = true;
            log('Start date cannot be after end date.', 'ERROR');
            statusMessage.textContent = 'Error: Invalid date range.';
            return;
        }
        
        logDetails.open = true;
        setFetchingState(true);
        resultsSection.style.display = 'block';
        log('Starting fetch process...');
        
        try {
            const allTweets: Tweet[] = [];
            const allMedia: Media[] = [];
            const mediaKeys = new Set<string>();
            
            const selectedEndpoint = (document.querySelector('input[name="endpoint"]:checked') as HTMLInputElement).value;
            const endpointPath = selectedEndpoint === 'recent' ? '/2/tweets/search/recent' : '/2/tweets/search/all';


            let query = `from:${handle}`;
            if (excludeRetweetsCheckbox.checked) query += ' -is:retweet';
            if (excludeRepliesCheckbox.checked) query += ' -is:reply';
            query += ' has:media';
            
            const params = new URLSearchParams({
                'query': query,
                'tweet.fields': 'created_at,attachments,text',
                'media.fields': 'media_key,type,url',
                'expansions': 'attachments.media_keys',
                'start_time': new Date(startDate + 'T00:00:00.000Z').toISOString(),
                'end_time': new Date(endDate + 'T23:59:59.999Z').toISOString(),
                'max_results': '100',
            });
            
            let nextToken: string | null = null;
            let page = 1;

            statusMessage.textContent = 'Fetching tweets...';

            do {
                log(`Fetching page ${page}...`);
                const pageParams = new URLSearchParams(params);
                if (nextToken) {
                    pageParams.set('next_token', nextToken);
                }

                const apiBase = proxyUrl.endsWith('/') ? proxyUrl.slice(0, -1) : proxyUrl;
                const apiUrl = `${apiBase}${endpointPath}?${pageParams.toString()}`;
                log(`API URL: ${apiUrl}`, 'INFO');
                
                // The Authorization header is no longer sent from the client
                const data = await fetchWithRetry(apiUrl, {});

                if (data.meta.result_count === 0) {
                    log('No more tweets found.', 'INFO');
                    break;
                }

                const tweets = data.data || [];
                const includedMedia = data.includes?.media || [];

                allTweets.push(...tweets);
                for(const media of includedMedia) {
                    if (!mediaKeys.has(media.media_key)) {
                        allMedia.push(media);
                        mediaKeys.add(media.media_key);
                    }
                }

                counter.textContent = `${allTweets.length} tweets found...`;
                nextToken = data.meta.next_token || null;
                page++;
                updateProgress(page % 10 * 10); // Simple progress indicator
                await new Promise(res => setTimeout(res, 1100)); // Respect rate limits pro-actively
                
            } while (nextToken);

            updateProgress(100);
            statusMessage.textContent = 'Processing data...';
            log(`Fetch complete. Total tweets found: ${allTweets.length}. Total unique media items: ${allMedia.length}.`, 'SUCCESS');
            
            // --- Process Data ---
            const mediaMap = new Map(allMedia.map(m => [m.media_key, m]));
            let photos: TweetWithPhoto[] = [];

            for (const tweet of allTweets) {
                if (tweet.attachments?.media_keys) {
                    for (const key of tweet.attachments.media_keys) {
                        const media = mediaMap.get(key);
                        if (media && media.type === 'photo' && media.url) {
                            photos.push({
                                text: tweet.text,
                                photoUrl: media.url,
                                createdAt: tweet.created_at,
                                mediaKey: media.media_key,
                            });
                        }
                    }
                }
            }
            
            // Deduplicate photos by media key
            const uniquePhotosMap = new Map<string, TweetWithPhoto>();
            for(const photo of photos) {
              if(!uniquePhotosMap.has(photo.mediaKey)){
                uniquePhotosMap.set(photo.mediaKey, photo);
              }
            }
            const uniquePhotos = Array.from(uniquePhotosMap.values());
            
            // Sort by date ascending
            uniquePhotos.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
            
            log(`Processing complete. Found ${uniquePhotos.length} unique photos.`, 'SUCCESS');
            statusMessage.textContent = `Done! Found ${uniquePhotos.length} photos.`;
            counter.textContent = ``;

            displayResults(uniquePhotos);

        } catch (error) {
            console.error(error);
            const errorMessage = error instanceof Error ? error.message : String(error);

            if (errorMessage === 'X_API_UNAUTHORIZED') {
                actionableErrorDiv.innerHTML = `<strong>Authentication Failed (401)</strong>
                <p>The X API rejected your request because the Bearer Token is invalid or missing.</p>
                <div class="troubleshooting-step">
                  <h3>Check your Vhost Configuration</h3>
                  <p>This error means your proxy server is not adding the correct <code>Authorization</code> header.</p>
                  <ol>
                      <li>Go to the <strong>Vhost</strong> tab in CloudPanel.</li>
                      <li>Find the line: <code>proxy_set_header Authorization "Bearer YOUR_BEARER_TOKEN_HERE";</code></li>
                      <li>Ensure you have replaced <code>YOUR_BEARER_TOKEN_HERE</code> with your actual, valid Bearer Token.</li>
                      <li>Save the Vhost and try again.</li>
                  </ol>
                </div>`;
                actionableErrorDiv.style.display = 'block';
                log("Authentication failed. Check the Bearer Token in your proxy's Vhost configuration.", 'ERROR');
                statusMessage.textContent = 'Error: Authentication failed.';
            
            } else if (errorMessage === 'X_API_CLIENT_FORBIDDEN') {
                const selectedEndpoint = (document.querySelector('input[name="endpoint"]:checked') as HTMLInputElement).value;
                let errorHtml = `<strong>Client Forbidden (403): Your request was rejected by the X API.</strong>
                <p>Your Bearer Token is valid, but it does not have permission to access this resource.</p>
                 <div class="troubleshooting-step">
                    <h3>Check Your App's Access Level</h3>
                    <p>This usually means your developer App is on a tier that doesn't grant access to the endpoint you selected.</p>
                </div>`;

                if (selectedEndpoint === 'archive') {
                    errorHtml += `<div class="troubleshooting-step">
                        <h3>You are using Full Archive Search</h3>
                        <p>The <strong>Full Archive Search</strong> endpoint requires a paid plan or Academic Research access. Your token does not have this permission.</p>
                        <p><strong>Solution:</strong> Select the <strong>Recent Search</strong> option above, which works with free accounts.</p>
                    </div>`;
                } else {
                     errorHtml += `<div class="troubleshooting-step">
                        <h3>You are using Recent Search</h3>
                        <p>It's unusual to see this error on the Recent Search endpoint. Please double-check that your App is correctly configured inside a Project in the <a href="https://developer.x.com/en/portal/dashboard" target="_blank" rel="noopener noreferrer">X Developer Portal</a>.</p>
                    </div>`;
                }
                
                actionableErrorDiv.innerHTML = errorHtml;
                actionableErrorDiv.style.display = 'block';
                log('API access denied (Client Forbidden). Check your API access level.', 'ERROR');
                statusMessage.textContent = 'Error: Invalid API access level.';

            } else if (errorMessage === 'CORS_ERROR') {
                const appOrigin = window.location.origin;
                const proxyUrlValue = proxyUrlInput.value.trim() || 'your-proxy-url';
                 actionableErrorDiv.innerHTML = `<strong>CORS Troubleshooting: Your proxy is not configured correctly.</strong>
                <p>This is a server configuration issue. Your proxy must be configured to allow requests from this web app.</p>
                 <div class="troubleshooting-step">
                  <h3>Check your Vhost Configuration</h3>
                  <p>Ensure your Vhost configuration in CloudPanel contains the correct <code>add_header 'Access-Control-Allow-Origin' ...</code> directive pointing to <code>${appOrigin}</code>.</p>
                </div>`;
                actionableErrorDiv.style.display = 'block';
                log('Request failed due to a CORS policy error. See the troubleshooting guide above.', 'ERROR');
                statusMessage.textContent = 'Error: Proxy configuration issue.';
            } else if (errorMessage === 'RATE_LIMIT_HARD_STOP') {
                statusMessage.textContent = 'Rate limit reached. Please wait 15 minutes.';
                // The log message is already handled in fetchWithRetry
            }
            else {
                log(`An unexpected error occurred: ${errorMessage}`, 'ERROR');
                statusMessage.textContent = 'An error occurred. Check the log for details.';
            }
            updateProgress(0);
        } finally {
            setFetchingState(false);
        }
    };

    // Load config from config.js on startup
    loadConfig();

    fetchButton.addEventListener('click', handleFetch);
});