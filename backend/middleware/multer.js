import multer from 'multer'

const storage = multer.diskStorage({
    destination: function (req, file, callback) {
        callback(null, 'backend/uploads/')
    },
    filename: function (req, file, callback) {
        callback(null, file.originalname)
    }
})

const upload = multer({ storage })

export default upload
