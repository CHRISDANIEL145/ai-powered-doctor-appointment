import {
    CONSENT_PURPOSES,
    CURRENT_POLICY_VERSION,
    getPatientConsents,
    setConsentStatus
} from '../services/consentService.js';

export const listMyConsents = async (req, res) => {
    try {
        const consents = await getPatientConsents(req.user.id);
        return res.status(200).json({
            success: true,
            policyVersion: CURRENT_POLICY_VERSION,
            availablePurposes: CONSENT_PURPOSES,
            consents
        });
    } catch (error) {
        console.error('List consents error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to retrieve consents' });
    }
};

export const updateMyConsents = async (req, res) => {
    try {
        const userId = req.user.id;
        const { purpose, status, consents, policyVersion, reason } = req.body || {};

        // Support either single { purpose, status } or batch { consents: [{ purpose, status }] }
        const updates = Array.isArray(consents)
            ? consents
            : purpose && status
                ? [{ purpose, status }]
                : [];

        if (updates.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Provide either { purpose, status } or { consents: [...] }'
            });
        }

        const results = [];
        for (const item of updates) {
            const resItem = await setConsentStatus({
                userId,
                purpose: item.purpose,
                status: item.status,
                policyVersion: policyVersion || CURRENT_POLICY_VERSION,
                reason: item.reason || reason || '',
                actorId: userId,
                actorRole: 'patient',
                ip: req.ip,
                correlationId: req.correlationId
            });
            if (!resItem.ok) {
                return res.status(resItem.status).json({ success: false, message: resItem.message });
            }
            results.push(resItem.consent);
        }

        const currentConsents = await getPatientConsents(userId);
        return res.status(200).json({
            success: true,
            message: 'Consent preferences updated',
            consents: currentConsents
        });
    } catch (error) {
        console.error('Update consents error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to update consent preferences' });
    }
};

export const withdrawMyConsent = async (req, res) => {
    try {
        const userId = req.user.id;
        const { purpose, reason, policyVersion } = req.body || {};

        if (!purpose) {
            return res.status(400).json({ success: false, message: 'Consent purpose is required' });
        }

        const result = await setConsentStatus({
            userId,
            purpose,
            status: 'withdrawn',
            policyVersion: policyVersion || CURRENT_POLICY_VERSION,
            reason: reason || 'User requested withdrawal',
            actorId: userId,
            actorRole: 'patient',
            ip: req.ip,
            correlationId: req.correlationId
        });

        if (!result.ok) {
            return res.status(result.status).json({ success: false, message: result.message });
        }

        const currentConsents = await getPatientConsents(userId);
        return res.status(200).json({
            success: true,
            message: `Consent withdrawn for ${purpose}`,
            consents: currentConsents
        });
    } catch (error) {
        console.error('Withdraw consent error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to withdraw consent' });
    }
};
