import { BaseOptionComponent, useDomState } from "@html_builder/core/utils";
import { ImageShapeOption } from "@html_builder/plugins/image/image_shape_option";
import { ImageFilterOption } from "@html_builder/plugins/image/image_filter_option";
import { ImageFormatOption } from "@html_builder/plugins/image/image_format_option";
import { ImageTransformOption } from "./image_transform_option";
import { MediaSizeOption } from "./media_size_option";

export class ImageToolOption extends BaseOptionComponent {
    static template = "html_builder.ImageToolOption";
    static components = {
        ImageShapeOption,
        ImageFilterOption,
        ImageFormatOption,
        ImageTransformOption,
        MediaSizeOption,
    };
    static selector = "img";
    static exclude = "[data-oe-type='image'] > img:not([data-attachment-id])";
    static name = "imageToolOption";
    setup() {
        super.setup();
        this.state = useDomState((editingElement) => ({
            isImageAnimated: editingElement.classList.contains("o_animate"),
<<<<<<< 06e43433237b5a437bf0d4c4bb261688e2ee3ff8
            isGridMode: editingElement.closest(".o_grid_mode, .o_grid"),
            isSocialMediaImg: editingElement.classList.contains("social_media_img"),
||||||| f2e121db77af0e67a46084408be111c5d27322b1
            isDynamicSVG: editingElement.matches(dynamicSVGSelector),
=======
            isDynamicSVG: editingElement.matches(dynamicSVGSelector),
            isImageBinaryField: editingElement.parentElement.matches("[data-oe-type=image]"),
>>>>>>> 563789a89c796b5c328a67c8990e7be4cdf31b3f
        }));
    }
}
