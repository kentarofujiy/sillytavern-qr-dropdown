import { eventSource, event_types, getRequestHeaders, this_chid, characters } from '../../../../script.js';
import { extension_settings, renderExtensionTemplateAsync } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';
import { debounceAsync } from '../../../utils.js';
import { quickReplyApi } from '../../quick-reply/index.js';
import { QuickReplySet } from '../../quick-reply/src/QuickReplySet.js';
import { QuickReply } from '../../quick-reply/src/QuickReply.js';
import { selected_group } from '../../../group-chats.js';

const _VERBOSE = true;
const debug = (...msg) => _VERBOSE ? console.debug('[QR-Dropdown]', ...msg) : null;
const log = (...msg) => _VERBOSE ? console.log('[QR-Dropdown]', ...msg) : null;
const warn = (...msg) => _VERBOSE ? console.warn('[QR-Dropdown]', ...msg) : null;

const PREVIEW_CHARS = 10;
const EXTENSION_ID = 'qrDropdown';

const defaultSettings = {
    enabled: true,
    previewChars: PREVIEW_CHARS,
    autoCombined: true,
};

function getSettings() {
    if (!extension_settings[EXTENSION_ID]) {
        extension_settings[EXTENSION_ID] = { ...defaultSettings };
    }
    return extension_settings[EXTENSION_ID];
}

function saveSettings() {
    saveSettingsDebounced();
}

/** @type {HTMLElement} */ let dropdownContainer = null;
/** @type {HTMLSelectElement} */ let dropdownSelect = null;
/** @type {QuickReplySet[]} */ let visibleSets = [];
/** @type {boolean} */ let isReady = false;

/**
 * Get all visible Quick Reply sets from global, chat, and character configs
 */
function getVisibleSets(settings) {
    const sets = [];
    const addSets = (list) => {
        if (!list) return;
        for (const link of list) {
            if (link.isVisible && link.set) {
                sets.push(link.set);
            }
        }
    };
    
    addSets(settings.config?.setList);
    addSets(settings.chatConfig?.setList);
    addSets(settings.charConfig?.setList);
    
    return sets;
}

/**
 * Get all visible Quick Replies from all sets
 */
function getAllVisibleQRs() {
    const qrs = [];
    for (const set of visibleSets) {
        for (const qr of set.qrList) {
            if (!qr.isHidden) {
                qrs.push({ qr, set });
            }
        }
    }
    return qrs;
}

/**
 * Truncate text for preview
 */
function truncateText(text, maxChars) {
    if (!text) return '';
    const clean = text.replace(/\n/g, ' ').trim();
    if (clean.length <= maxChars) return clean;
    return clean.substring(0, maxChars) + '…';
}

/**
 * Build the dropdown UI
 */
function buildDropdown() {
    if (dropdownContainer) {
        dropdownContainer.remove();
        dropdownContainer = null;
    }
    
    const settings = getSettings();
    const allQRs = getAllVisibleQRs();
    
    if (allQRs.length === 0) {
        debug('No visible Quick Replies, skipping dropdown');
        return;
    }
    
    // Create container
    dropdownContainer = document.createElement('div');
    dropdownContainer.id = 'qr-dropdown-container';
    dropdownContainer.classList.add('flex-container');
    dropdownContainer.classList.add('flexGap5');
    dropdownContainer.style.cssText = `
        width: 100%;
        max-width: 100%;
        align-items: center;
        justify-content: center;
        order: 1;
    `;
    
    // Create select element
    dropdownSelect = document.createElement('select');
    dropdownSelect.id = 'qr-dropdown-select';
    dropdownSelect.classList.add('text_pole');
    dropdownSelect.style.cssText = `
        min-width: 150px;
        max-width: 300px;
        flex: 1;
    `;
    
    // Add default option
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = '— Quick Reply —';
    defaultOpt.disabled = true;
    defaultOpt.selected = true;
    dropdownSelect.appendChild(defaultOpt);
    
    // Group QRs by set and add to dropdown
    for (const set of visibleSets) {
        const setQRs = allQRs.filter(item => item.set === set);
        if (setQRs.length === 0) continue;
        
        // Add set separator (disabled option)
        const separator = document.createElement('option');
        separator.value = '';
        separator.textContent = `── ${set.name} ──`;
        separator.disabled = true;
        dropdownSelect.appendChild(separator);
        
        // Add each QR
        for (const { qr } of setQRs) {
            const option = document.createElement('option');
            option.value = `${set.name}|${qr.id}`;
            
            const preview = truncateText(qr.message, settings.previewChars);
            const label = qr.label || `QR #${qr.id}`;
            option.textContent = preview ? `${label} – ${preview}` : label;
            option.title = qr.message || qr.title || qr.label;
            
            dropdownSelect.appendChild(option);
        }
    }
    
    // Handle selection
    dropdownSelect.addEventListener('change', async (evt) => {
        const value = evt.target.value;
        if (!value) return;
        
        const [setName, qrId] = value.split('|');
        const qrs = QuickReplySet.get(setName);
        
        if (qrs) {
            const qr = qrs.qrList.find(q => q.id === parseInt(qrId, 10));
            if (qr) {
                try {
                    await qr.execute();
                } catch (error) {
                    console.error('[QR-Dropdown] Execute error:', error);
                    toastr.error('Quick Reply execution failed');
                }
            }
        }
        
        // Reset to default
        dropdownSelect.value = '';
    });
    
    dropdownContainer.appendChild(dropdownSelect);
    
    // Insert before the original QR bar
    const qrBar = document.querySelector('#qr--bar');
    if (qrBar) {
        qrBar.style.display = 'none';
        const sendForm = document.querySelector('#send_form');
        if (sendForm && sendForm.firstChild) {
            sendForm.insertBefore(dropdownContainer, sendForm.firstChild);
        } else if (sendForm) {
            sendForm.appendChild(dropdownContainer);
        } else {
            document.querySelector('#qr--bar')?.insertAdjacentElement('beforebegin', dropdownContainer);
        }
    } else {
        // Fallback: insert before send_form
        const sendForm = document.querySelector('#send_form');
        if (sendForm && sendForm.firstChild) {
            sendForm.insertBefore(dropdownContainer, sendForm.firstChild);
        } else if (sendForm) {
            sendForm.appendChild(dropdownContainer);
        }
    }
    
    debug('Dropdown built with', allQRs.length, 'Quick Replies');
}

/**
 * Hide the original QR bar
 */
function hideOriginalQRBar() {
    const qrBar = document.querySelector('#qr--bar');
    if (qrBar) {
        qrBar.style.display = 'none';
    }
}

/**
 * Show the original QR bar
 */
function showOriginalQRBar() {
    const qrBar = document.querySelector('#qr--bar');
    if (qrBar) {
        qrBar.style.display = '';
    }
}

/**
 * Refresh the dropdown
 */
function refresh() {
    if (!isReady) return;
    
    const settings = getSettings();
    if (!settings.enabled) {
        removeDropdown();
        showOriginalQRBar();
        return;
    }
    
    visibleSets = getVisibleSets(extension_settings.quickReplyV2);
    buildDropdown();
    hideOriginalQRBar();
}

/**
 * Remove the dropdown
 */
function removeDropdown() {
    if (dropdownContainer) {
        dropdownContainer.remove();
        dropdownContainer = null;
        dropdownSelect = null;
    }
}

/**
 * Handle app ready
 */
const onAppReady = async () => {
    log('APP_READY');
    isReady = true;
    refresh();
};

/**
 * Handle chat change
 */
const onChatChanged = async (chatIdx) => {
    log('CHAT_CHANGED', chatIdx);
    await new Promise(resolve => setTimeout(resolve, 100));
    refresh();
};

/**
 * Handle character message (bot response)
 */
const onCharacterMessage = async () => {
    // Small delay to ensure settings are loaded
    await new Promise(resolve => setTimeout(resolve, 50));
    if (isReady) {
        refresh();
    }
};

/**
 * Initialize the extension
 */
function init() {
    log('Initializing QR Dropdown extension');
    
    const settings = getSettings();
    
    // Check if quick-reply is available
    if (!extension_settings.quickReplyV2) {
        warn('Quick Reply V2 not found, extension disabled');
        return;
    }
    
    // Apply default settings
    if (settings.autoCombined) {
        extension_settings.quickReplyV2.isCombined = true;
    }
    
    // Set up event listeners
    eventSource.on(event_types.APP_READY, onAppReady);
    eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, onCharacterMessage);
    
    // Initial refresh
    visibleSets = getVisibleSets(extension_settings.quickReplyV2);
    
    log('QR Dropdown extension initialized');
}

// Handle cleanup on reload
window.addEventListener('beforeunload', () => {
    removeDropdown();
    showOriginalQRBar();
});

// Auto-initialize when DOM is ready
jQuery(async () => {
    init();
    console.log('[QR-Dropdown] Extension loaded');
});
