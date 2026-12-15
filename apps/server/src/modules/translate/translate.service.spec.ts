import { BadRequestException } from "@nestjs/common";

import { DEEP_L } from "./deepL";
import { TranslateService } from "./translate.service";

jest.mock("./deepL", () => ({ DEEP_L: { handleTranslation: jest.fn() } }));

describe("TranslateService", () => {
    const handleTranslationMock = jest.mocked(DEEP_L.handleTranslation);
    let service: TranslateService;

    beforeEach(() => {
        handleTranslationMock.mockReset();
        service = new TranslateService();
    });

    it("delegates the translation to DeepL", async () => {
        handleTranslationMock.mockResolvedValue({ fr: "Bonjour" });
        const dto = { origin: "en", targets: ["fr"], text: "Hello" };

        await expect(service.translate(dto)).resolves.toEqual({ fr: "Bonjour" });
        expect(handleTranslationMock).toHaveBeenCalledWith(dto);
    });

    it("throws BadRequestException without calling DeepL when the text is blank", async () => {
        await expect(service.translate({ origin: "en", targets: ["fr"], text: "   " })).rejects.toBeInstanceOf(BadRequestException);
        expect(handleTranslationMock).not.toHaveBeenCalled();
    });
});
