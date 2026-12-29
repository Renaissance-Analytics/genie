import type { ReactNode } from 'react';
import { pressOfFeature } from '../../core/feature-press.js';
import type { ActOutcome, FeatureAction } from '../features.js';
import { HostButton, type HostButtonProps } from './HostButton.js';

export type AskFeature = (action: FeatureAction) => void | Promise<ActOutcome>;

/**
 * A BUTTON FOR ONE FEATURE ACTION (Tynn #1285). Which press it is comes from the action itself (core/feature-press.ts), so every
 * button for the same thing, here and in every other window of the host, shows the same work.
 */
export function ActButton({ ask, onAction, ...button }: Omit<HostButtonProps, 'action' | 'of' | 'run'> & { ask: FeatureAction; onAction: AskFeature; children?: ReactNode }) {
    return <HostButton {...button} {...pressOfFeature(ask)} run={() => onAction(ask)} />;
}
