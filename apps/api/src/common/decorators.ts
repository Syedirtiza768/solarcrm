import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMISSIONS = 'permissions';
/** All listed permissions are required. */
export const RequirePermissions = (...perms: string[]) => SetMetadata(PERMISSIONS, perms);

export const API_KEY_SCOPES = 'apiKeyScopes';
/** Route may be called with a service API key carrying one of these scopes. */
export const AllowApiKey = (...scopes: string[]) => SetMetadata(API_KEY_SCOPES, scopes);

export const SKIP_CSRF = 'skipCsrf';
export const SkipCsrf = () => SetMetadata(SKIP_CSRF, true);
