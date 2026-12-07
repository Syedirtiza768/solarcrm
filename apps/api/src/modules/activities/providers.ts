import { CustomFieldsService } from './custom-fields.service';
import { StorageService } from './storage.service';
import { TimelineService } from './timeline.service';

export const ActivitiesTimelineProviders = [TimelineService, CustomFieldsService, StorageService];
