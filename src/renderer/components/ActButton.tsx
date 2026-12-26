import type { ReactNode } from 'react';
import type { ActOutcome, FeatureAction } from '../features.js';
import { HostButton, type HostButtonProps } from './HostButton.js';

export type AskFeature = (action: FeatureAction) => void | Promise<ActOutcome>;

export function ActButton({ ask, onAction, ...button }: Omit<HostButtonProps, 'action' | 'of' | 'run'> & { ask: FeatureAction; onAction: AskFeature; children?: ReactNode }) {
    return <HostButton {...button} action="feature.act" run={() => onAction(ask)} />;
}
