import { OAuthProvider, OAuthProviderReadModel } from "../schemas/oauth-provider.schema";
import { BaseRepository, IBaseRepository } from "../../../common/repositories/base.repository";
import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";

export interface IOAuthProviderRepository extends IBaseRepository<OAuthProvider> {

    findByProviderAndProviderId(provider: string, provider_user_id: string): Promise<OAuthProviderReadModel | null>;
}

@Injectable()
export class OAuthProviderRepository 
    extends BaseRepository<OAuthProvider>
    implements IOAuthProviderRepository {
    constructor(
        @InjectModel(OAuthProvider.name)
        private readonly providerModel: Model<OAuthProvider>
    ) {
        super(providerModel);
    }

    async findByProviderAndProviderId(provider: string, provider_user_id: string): Promise<OAuthProviderReadModel | null> {
        return this.providerModel.findOne({ provider, provider_user_id }).lean().exec();
    }

}