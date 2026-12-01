import jwt from 'jsonwebtoken'

// admin auth middleware
const authAdmin = async (req, res, next) => {
    try {
        const { atoken } = req.headers
        if (!atoken) {
            return res.status(401).json({ success: false, message: "Unauthorized access - No token provided" })
        }

        const token_decode = jwt.verify(atoken, process.env.JWT_SECRET)

        // Check if token is admin token (contains isAdmin flag)
        if (token_decode.isAdmin !== true) {
            return res.status(403).json({ success: false, message: "Unauthorized access - Not an admin" })
        }

        next()

    } catch (error) {
        console.log(error)
        res.status(401).json({ success: false, message: "Token expired or invalid" })
    }
}

export default authAdmin