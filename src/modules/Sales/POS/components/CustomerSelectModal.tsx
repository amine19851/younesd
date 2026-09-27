import React from 'react';
import { CustomerHubModal, CustomerHubModalProps } from './CustomerHubModal';

/**
 * CustomerSelectModal — Wrapper around the unified CustomerHubModal
 * for complete backward-compatibility with legacy imports and test suites.
 */
export const CustomerSelectModal: React.FC<CustomerHubModalProps> = props => {
  return <CustomerHubModal {...props} />;
};

export { CustomerHubModal };
export type { CustomerHubModalProps };
