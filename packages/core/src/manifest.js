/** Validate current Vundeka project manifests and legacy PAXI manifests. */
export function validateManifest(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { valid: false, errors: ['Manifest must be an object'] };
  if (typeof value.name !== 'string' || !/^[a-z][a-z0-9-]{1,48}$/.test(value.name)) {
    errors.push('name must be 2-49 lowercase letters, numbers or hyphens and start with a letter');
  }

  if (value.language === 'vundeka') {
    if (typeof value.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.version)) {
      errors.push('version must be a valid numeric major.minor.patch version');
    }
    if (typeof value.entry !== 'string' || !value.entry || value.entry.startsWith('/') || value.entry.includes('\\') || value.entry.includes('\0') || !/\.(?:vdk|paxi)$/i.test(value.entry) || value.entry.split('/').includes('..')) {
      errors.push('entry must be a project-relative .vdk or .paxi source file without parent-directory segments');
    }
    if (value.dependencies != null) {
      if (!value.dependencies || typeof value.dependencies !== 'object' || Array.isArray(value.dependencies)) {
        errors.push('dependencies must be an object mapping package names to local file: directory sources');
      } else {
        for (const [packageName, source] of Object.entries(value.dependencies)) {
          if (!/^(?:@[a-z0-9][a-z0-9._-]{0,38}\/)?[a-z0-9][a-z0-9._-]{0,63}$/.test(packageName)) {
            errors.push(`dependency name ${JSON.stringify(packageName)} is not a valid Vundeka package name`);
          }
          if (typeof source !== 'string' || !source.startsWith('file:')) {
            errors.push(`dependencies.${packageName} must use a local file: directory source in this release`);
          } else {
            const path = source.slice(5);
            if (!path || path.startsWith('/') || path.includes('\\') || /[?#\0]/.test(path) || path.split('/').some(part => part === '')) {
              errors.push(`dependencies.${packageName} has an invalid project-relative file: path`);
            }
          }
        }
      }
    }

    if (value.runtime != null) {
      if (!value.runtime || typeof value.runtime !== 'object' || Array.isArray(value.runtime)) {
        errors.push('runtime must be an object with optional target and import fields');
      } else {
        if (value.runtime.target != null && !['frontend', 'legacy'].includes(value.runtime.target)) {
          errors.push('runtime.target must be frontend or legacy');
        }
        if (value.runtime.import != null && (typeof value.runtime.import !== 'string' ||
            !value.runtime.import.trim() || /[\n\r"]/.test(value.runtime.import))) {
          errors.push('runtime.import must be a non-empty safe JavaScript module specifier');
        }
      }
    }

    if (value.resourceLimits != null) {
      const limits = value.resourceLimits;
      const allowed = {
        maxSourceBytes: 16_777_216,
        maxProjectSourceBytes: 134_217_728,
        maxProjectModules: 4096,
        maxDependencyDepth: 256
      };
      if (!limits || typeof limits !== 'object' || Array.isArray(limits)) {
        errors.push('resourceLimits must be an object containing positive integer compiler resource limits');
      } else {
        for (const [name, value] of Object.entries(limits)) {
          if (!Object.hasOwn(allowed, name)) {
            errors.push(`resourceLimits.${name} is not a supported project resource limit`);
          } else if (!Number.isSafeInteger(value) || value < 1 || value > allowed[name]) {
            errors.push(`resourceLimits.${name} must be an integer between 1 and ${allowed[name]}`);
          }
        }
        const maxSourceBytes = limits.maxSourceBytes ?? 1_048_576;
        const maxProjectSourceBytes = limits.maxProjectSourceBytes ?? 10_485_760;
        if (Number.isSafeInteger(maxSourceBytes) && Number.isSafeInteger(maxProjectSourceBytes) &&
            maxProjectSourceBytes < maxSourceBytes) {
          errors.push('resourceLimits.maxProjectSourceBytes must be greater than or equal to resourceLimits.maxSourceBytes');
        }
      }
    }

    if (value.publicEnv != null) {
      if (!value.publicEnv || typeof value.publicEnv !== 'object' || Array.isArray(value.publicEnv)) {
        errors.push('publicEnv must be an object mapping public names to environment variable names');
      } else {
        for (const [publicName, environmentName] of Object.entries(value.publicEnv)) {
          if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(publicName)) errors.push(`publicEnv key ${JSON.stringify(publicName)} must be an uppercase identifier (2-64 characters)`);
          else if (/(?:SECRET|PASSWORD|PRIVATE|SERVICE_ROLE|DATABASE_URL|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET|JWT_SECRET|SIGNING_KEY|WEBHOOK_SECRET)/i.test(publicName)) errors.push(`publicEnv key ${publicName} looks sensitive and cannot be exposed in a browser build`);
          if (typeof environmentName !== 'string' || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(environmentName)) {
            errors.push(`publicEnv.${publicName} must name a valid uppercase environment variable`);
          } else if (/(?:SECRET|PASSWORD|PRIVATE|SERVICE_ROLE|DATABASE_URL|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET|JWT_SECRET|SIGNING_KEY|WEBHOOK_SECRET)/i.test(environmentName)) {
            errors.push(`publicEnv.${publicName} references a secret-looking variable (${environmentName}); server secrets must never be exposed in browser builds`);
          }
        }
      }
    }
    return { valid: errors.length === 0, errors, format: 'vundeka' };
  }

  if (value.language != null) errors.push('language must be "vundeka" for a Vundeka manifest');
  if (!['paxi', 'python', 'external', 'node', 'php', 'java', 'dotnet'].includes(value.backend)) {
    errors.push('backend must be paxi, python, node, php, java, dotnet or external');
  }
  if (value.backendUrl != null && typeof value.backendUrl !== 'string') errors.push('backendUrl must be a string');
  return { valid: errors.length === 0, errors, format: 'legacy' };
}
