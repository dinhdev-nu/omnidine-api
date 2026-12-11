import { reportCommandFailure } from './local-environment';
import { runLocal } from './run-local';

void runLocal(process.argv.slice(2), true, 'integration').catch(reportCommandFailure);
