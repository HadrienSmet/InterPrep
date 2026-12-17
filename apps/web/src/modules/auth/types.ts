/** Body of signup / signin / refresh. The refresh token is not in it: the server sets it in an httpOnly cookie. */
export type AuthTokens = {
    readonly access_token: string;
    readonly user: {
        readonly cryptoSalt: string;
        readonly email: string;
        readonly id: string;
    };
};
