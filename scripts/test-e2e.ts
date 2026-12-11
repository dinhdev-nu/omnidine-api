import { reportCommandFailure } from './local-environment';
import { runLocal } from './run-local';

void runLocal(process.argv.slice(2), true, 'e2e').catch(reportCommandFailure);
